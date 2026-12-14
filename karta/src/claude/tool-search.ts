import type Anthropic from "@anthropic-ai/sdk";
import { isDirectToolCaller } from "./programmatic.js";

const SEARCH_NAME = "tool_search_tool_bm25";
const MIN_SEARCH_TOOLS = 10;
const MAX_SEARCH_TOOLS = 10_000;
const badSearch = (): never => { throw new Error("Découverte d’outils invalide ou incomplète"); };
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const validId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200 && !/[^A-Za-z0-9_-]/.test(value);

/** The input is already the deduplicated, agent-scoped catalogue. The host
 * opts in for one exact model on the native route. No tools are registered. */
export function prepareNativeToolSearch(tools: Anthropic.Tool[], qualified: boolean) {
  if (!qualified || tools.length < MIN_SEARCH_TOOLS || tools.length > MAX_SEARCH_TOOLS
    || tools.some(tool => tool.name === SEARCH_NAME)) return undefined;
  return {
    names: new Set(tools.map(tool => tool.name)),
    tools: [
      { name: SEARCH_NAME, type: "tool_search_tool_bm25_20251119" },
      // The strict provider grammar rejects open objects and bounds used by
      // the real KARTA catalogue. Send the original schemas as normal tools;
      // the transport validates discovered calls recursively on the host.
      ...tools.map(tool => ({
        name: tool.name, description: tool.description, input_schema: tool.input_schema, defer_loading: true,
      })),
    ],
  };
}

/** Search runs at the provider. Verify the whole discovery transcript before
 * passing ordinary decisions to the existing KARTA validator and executor. */
export function toolSearchDecisionBlocks<T>(blocks: readonly T[], names: ReadonlySet<string>): T[] {
  const decision: T[] = [];
  const ids = new Set<string>();
  const pending = new Map<string, number>();
  const discovered = new Set<string>();
  for (const block of blocks) {
    if (!record(block)) return badSearch();
    if (block.type === "server_tool_use") {
      if (block.name !== SEARCH_NAME || !isDirectToolCaller(block.caller) || !validId(block.id)
        || ids.has(block.id) || !record(block.input)) return badSearch();
      const { query, limit = 5 } = block.input;
      if (typeof query !== "string" || query.length > 1000 || !query.trim() || [...query].length > 500
        || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > MAX_SEARCH_TOOLS
        || Object.keys(block.input).some(key => key !== "query" && key !== "limit")) return badSearch();
      ids.add(block.id);
      pending.set(block.id, Number(limit));
    } else if (block.type === "tool_search_tool_result") {
      if (!validId(block.tool_use_id)) return badSearch();
      const limit = pending.get(block.tool_use_id);
      const body = block.content;
      if (limit === undefined || !record(body) || body.type !== "tool_search_tool_search_result"
        || !Array.isArray(body.tool_references) || body.tool_references.length > limit) return badSearch();
      for (const ref of body.tool_references) {
        if (!record(ref) || ref.type !== "tool_reference" || typeof ref.tool_name !== "string"
          || !names.has(ref.tool_name)) return badSearch();
        discovered.add(ref.tool_name);
      }
      pending.delete(block.tool_use_id);
    } else {
      if (block.type === "tool_use") {
        if (!validId(block.id) || ids.has(block.id) || typeof block.name !== "string"
          || !discovered.has(block.name)) return badSearch();
        ids.add(block.id);
      }
      decision.push(block);
    }
  }
  if (pending.size) return badSearch();
  return decision;
}
