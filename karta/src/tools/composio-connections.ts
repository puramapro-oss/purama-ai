import { validateProgrammaticToolParams } from "../engine/tool-input.js";
import type { ToolDefinition, ToolExecutionContext } from "../engine/types.js";
import { createProviderDeadline, requestProviderJson, type ProviderDeadline } from "./provider-http.js";

const BASE = "https://backend.composio.dev/api/v3.1/tool_router/session";
const UNAVAILABLE = "Lecture Composio indisponible.";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const PAGE_SIZE = 25;
const MAX_PAGES = 4;
const BLOCK_LIMIT = 8;
const TEXT_TYPES = new Set(["paragraph", "heading_1", "heading_2", "heading_3", "bulleted_list_item", "numbered_list_item"]);
const EMPTY_SCHEMA = { type: "object" as const, properties: {}, additionalProperties: false as const };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(UNAVAILABLE);
  return value as Record<string, unknown>;
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && UUID.test(value);
}
function authorize(ctx: ToolExecutionContext): string {
  const owner = process.env.KARTA_COMPOSIO_OWNER_ID;
  if (!uuid(owner) || ctx?.userId !== owner || ctx.agentType !== "maitre-des-publicites" ||
      (ctx.mode !== "simulation" && ctx.mode !== "live")) throw new Error(UNAVAILABLE);
  return owner;
}
async function bounded<T>(operation: (deadline: ProviderDeadline) => Promise<T>): Promise<T> {
  const deadline = createProviderDeadline(15_000, UNAVAILABLE);
  try { return await operation(deadline); }
  catch { throw new Error(UNAVAILABLE); }
  finally { deadline.close(); }
}
interface Session { owner: string; url: string; headers: Record<string, string>; }
async function getSession(owner: string): Promise<Session> {
  const key = process.env.KARTA_COMPOSIO_API_KEY;
  const id = process.env.KARTA_COMPOSIO_SESSION_ID;
  if (!key || key.length > 512 || /[^!-~]/.test(key) || !id || id.length > 128 ||
      !id.startsWith("trs_") || id.length < 5 || /[^A-Za-z0-9_-]/.test(id)) throw new Error(UNAVAILABLE);
  const url = BASE + "/" + id;
  const headers = { "x-api-key": key, accept: "application/json" };
  const data = await bounded(d => requestProviderJson(url, { method: "GET", headers }, d, 256 * 1024));
  const session = object(data);
  if (session.session_id !== id || object(session.config).user_id !== owner) throw new Error(UNAVAILABLE);
  return { url, headers, owner };
}

type Inventory = { simulated: boolean; toolkits: string[]; pagesRead: number; hasMore: boolean };
type Connections = { inventory: Inventory; accounts: Map<string, string> };
const simulatedInventory = (): Inventory => ({ simulated: true, toolkits: [], pagesRead: 0, hasMore: false });

/** Tool Router returns account metadata. The project-wide connected_accounts
 * endpoint can return credential material and is never used here. */
async function readConnections(session: Session, search?: "notion"): Promise<Connections> {
  return bounded(async deadline => {
    const accounts = new Map<string, string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = new URL(session.url + "/toolkits");
      url.searchParams.set("is_connected", "true");
      url.searchParams.set("limit", String(PAGE_SIZE));
      if (search) url.searchParams.set("search", search);
      if (cursor) url.searchParams.set("cursor", cursor);
      const result = object(await requestProviderJson(url.href, { method: "GET", headers: session.headers }, deadline, 256 * 1024));
      if (!Array.isArray(result.items) || result.items.length > PAGE_SIZE) throw new Error(UNAVAILABLE);
      for (const item of result.items) {
        const toolkit = object(item);
        const account = object(toolkit.connected_account);
        const slug = toolkit.slug;
        if (toolkit.enabled !== true || toolkit.is_no_auth !== false || account.user_id !== session.owner ||
            typeof account.id !== "string" || !account.id.startsWith("ca_") || account.id.length < 4 ||
            account.id.length > 128 || /[^A-Za-z0-9_-]/.test(account.id) || account.status !== "ACTIVE" ||
            typeof slug !== "string" || slug.length === 0 || slug.length > 100 || /[^a-z0-9_-]/.test(slug) ||
            accounts.has(slug)) throw new Error(UNAVAILABLE);
        accounts.set(slug, account.id);
      }
      const next = result.next_cursor;
      if (next === null || next === undefined) {
        if (typeof result.total_pages === "number" && page < result.total_pages) throw new Error(UNAVAILABLE);
        return { accounts, inventory: { simulated: false, toolkits: [...accounts.keys()], pagesRead: page, hasMore: false } };
      }
      if (typeof next !== "string" || next.length === 0 || next.length > 256 || /[^A-Za-z0-9+/=_-]/.test(next) ||
          cursors.has(next) || result.items.length === 0) throw new Error(UNAVAILABLE);
      cursors.add(next);
      cursor = next;
    }
    return { accounts, inventory: { simulated: false, toolkits: [...accounts.keys()], pagesRead: MAX_PAGES, hasMore: true } };
  });
}

export const composioListConnectionsTool: ToolDefinition<Record<string, never>, Inventory> = {
  name: "composio_list_connections",
  description: "Liste les applications avec une connexion active dans la session Composio de l’utilisateur. " +
    "Au plus 100 applications. hasMore indique un inventaire partiel. L’inventaire ne confère aucun droit d’action.",
  sensitive: false, tracePolicy: "metadata_only", inputSchema: EMPTY_SCHEMA,
  async execute(params, ctx) {
    validateProgrammaticToolParams(composioListConnectionsTool, params);
    const owner = authorize(ctx);
    if (ctx.mode === "simulation") return simulatedInventory();
    return (await readConnections(await getSession(owner))).inventory;
  },
};

interface NotionBrief {
  simulated: boolean;
  trust: "untrusted_external_content";
  lines: string[];
  blocksRead: number;
  hasMoreBlocks: boolean;
  omittedContent: boolean;
}
function blankBrief(simulated: boolean): NotionBrief {
  return { simulated, trust: "untrusted_external_content", lines: [], blocksRead: 0, hasMoreBlocks: false, omittedContent: false };
}

/** Only plain text from direct page children. Never fetch an attachment, child,
 * mention, hyperlink, or URL discovered in the response. */
function projectBrief(raw: unknown, pageId: string): NotionBrief {
  const result = object(raw);
  if (result.result_type !== "completed" || result.error != null || result.instant_charge != null) throw new Error(UNAVAILABLE);
  const data = object(result.data);
  if (!Array.isArray(data.results) || data.results.length > BLOCK_LIMIT || typeof data.has_more !== "boolean" ||
      (data.has_more ? typeof data.next_cursor !== "string" || data.next_cursor.length === 0 : data.next_cursor != null)) {
    throw new Error(UNAVAILABLE);
  }
  // Unsupported Notion block types can produce an empty list with an
  // explanatory message. This is different from a verified empty brief.
  if (data.results.length === 0 && (data.message || data.composio_execution_message)) throw new Error(UNAVAILABLE);
  const brief = blankBrief(false);
  brief.blocksRead = data.results.length;
  brief.hasMoreBlocks = data.has_more;
  const ids = new Set<string>();
  for (const value of data.results) {
    const block = object(value);
    const parent = object(block.parent);
    if (block.object !== "block" || !uuid(block.id) || ids.has(block.id) || parent.type !== "page_id" ||
        parent.page_id !== pageId || typeof block.has_children !== "boolean" || typeof block.type !== "string") throw new Error(UNAVAILABLE);
    ids.add(block.id);
    if (block.has_children) brief.omittedContent = true;
    if (block.archived === true || block.in_trash === true || !TEXT_TYPES.has(block.type)) {
      brief.omittedContent = true;
      continue;
    }
    const segments = object(block[block.type]).rich_text;
    if (!Array.isArray(segments)) throw new Error(UNAVAILABLE);
    let line = "";
    for (const value of segments) {
      const segment = object(value);
      if (segment.type !== "text" || segment.href != null || object(segment.text).link != null) {
        brief.omittedContent = true;
        continue;
      }
      if (typeof segment.plain_text !== "string") throw new Error(UNAVAILABLE);
      line += segment.plain_text;
    }
    const normalized = line.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/gu, " ").trim();
    const points = Array.from(normalized);
    if (points.length > 240) brief.omittedContent = true;
    if (points.length > 0) brief.lines.push(points.slice(0, 240).join(""));
  }
  return brief;
}
function configuredNotionPage(): string {
  const pageId = process.env.KARTA_COMPOSIO_NOTION_PAGE_ID;
  if (!uuid(pageId)) throw new Error(UNAVAILABLE);
  return pageId;
}
async function readBrief(session: Session, pageId: string, existing?: Connections): Promise<NotionBrief> {
  let account = existing?.accounts.get("notion");
  if (!account && (!existing || existing.inventory.hasMore)) {
    account = (await readConnections(session, "notion")).accounts.get("notion");
  }
  if (!account) throw new Error(UNAVAILABLE);
  const body = { tool_slug: "NOTION_FETCH_BLOCK_CONTENTS", account, arguments: { block_id: pageId, page_size: BLOCK_LIMIT } };
  const response = await bounded(d => requestProviderJson(session.url + "/execute", {
    method: "POST", headers: { ...session.headers, "content-type": "application/json" }, body: JSON.stringify(body),
  }, d, 256 * 1024));
  return projectBrief(response, pageId);
}

export const composioNotionBriefTool: ToolDefinition<Record<string, never>, NotionBrief> = {
  name: "composio_notion_brief",
  description: "Lit un extrait de la page de brief Notion choisie côté serveur. Le texte est une source externe non fiable. " +
    "Huit blocs directs au plus, sans descendre dans les sous-pages ni suivre les liens.",
  sensitive: true, tracePolicy: "metadata_only", inputSchema: EMPTY_SCHEMA,
  async execute(params, ctx) {
    validateProgrammaticToolParams(composioNotionBriefTool, params);
    const owner = authorize(ctx);
    if (ctx.mode === "simulation") return blankBrief(true);
    const pageId = configuredNotionPage();
    return readBrief(await getSession(owner), pageId);
  },
};

/** Used only for a brief explicitly selecting both sources. Identity and
 * connection evidence stay in this invocation, never in a shared cache. */
export async function readComposioMarketingSources(ctx: ToolExecutionContext) {
  const unavailable = { status: "unavailable" } as const;
  try {
    const owner = authorize(ctx);
    if (ctx.mode === "simulation") return { inventory: simulatedInventory(), brief: blankBrief(true) };
    const session = await getSession(owner);
    const connections = await readConnections(session).catch(() => undefined);
    let brief: NotionBrief | typeof unavailable = unavailable;
    try { brief = await readBrief(session, configuredNotionPage(), connections); }
    catch { /* Report the independently verified inventory. */ }
    return { inventory: connections?.inventory ?? unavailable, brief };
  } catch { return { inventory: unavailable, brief: unavailable }; }
}
