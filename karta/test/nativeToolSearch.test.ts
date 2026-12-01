import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaudeDecideInput } from "../src/claude/types.js";
import type { AnyToolDefinition } from "../src/engine/types.js";

vi.mock("../src/config.js", () => ({ config: {
  anthropicApiKey: "synthetic-test-key", anthropicModelMain: "fixture-main", anthropicModelFast: "fixture-fast",
  anthropicTimeoutMs: 3000, anthropicProgrammaticReads: "on",
} }));
vi.mock("../src/db/supabase.js", () => ({ supabase: {} }));
import { CUSTOM_AGENT_TOOLS } from "../src/tools/customRegistry.js";
import { normalizeModelCatalog } from "../src/claude/execution-profile.js";
import { createRealClaudeClient } from "../src/claude/real.js";

const searchName = "tool_search_tool_bm25";
const model = "fixture-main";
const profile = { model, reasoning: "budget" as const, maxOutputTokens: 16_384 };
const qualified = { ...profile, toolSearch: true as const };
const transport = vi.fn<typeof fetch>();
const onUsage = vi.fn();
const execute = vi.fn();
const tools: AnyToolDefinition[] = Array.from({ length: 10 }, (_, index) => ({
  name: `reader_${index}`, description: `Read dataset ${index}`, sensitive: false,
  inputSchema: { type: "object", properties: { count: { type: "integer", minimum: 1 } },
    required: ["count"], additionalProperties: false },
  execute,
}));
const input = (extra: Partial<ClaudeDecideInput> = {}): ClaudeDecideInput => ({
  systemPrompt: "Lire la sélection demandée.", agentType: "custom:test", context: {}, tools, onUsage, ...extra,
});
const search = { type: "server_tool_use", id: "srvtoolu_search", name: searchName, input: { query: "dataset 4" } };
const searchResult = (names: string[] = ["reader_4"], id = search.id) => ({
  type: "tool_search_tool_result", tool_use_id: id,
  content: { type: "tool_search_tool_search_result", tool_references: names.map(tool_name => ({ type: "tool_reference", tool_name })) },
});
const call = { type: "tool_use", id: "toolu_read", name: "reader_4", input: { count: 3 } };
const conclusion = { type: "text", text: "Sélection terminée." };
function respond(content: unknown[], stopReason = "tool_use", responseModel = model) {
  transport.mockResolvedValueOnce(Response.json({
    id: "msg_fixture", type: "message", role: "assistant", model: responseModel, content, stop_reason: stopReason,
    stop_sequence: null, usage: { input_tokens: 37, output_tokens: 11 },
  }));
}
function sent() {
  const [, init] = transport.mock.calls.at(-1)!;
  return JSON.parse(String(init?.body)) as {
    model: string; tools: Array<Record<string, unknown>>; max_tokens: number; thinking?: unknown;
  };
}
beforeEach(() => {
  vi.stubEnv("ANTHROPIC_BASE_URL", undefined);
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", undefined);
  vi.stubEnv("KARTA_MODEL_PROFILES_JSON", undefined);
  vi.stubGlobal("fetch", transport);
  transport.mockReset().mockRejectedValue(new Error("Unexpected HTTP call"));
  execute.mockReset(); onUsage.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("progressive native tool discovery through the pinned SDK", () => {
  it("submits deferred definitions, preserves model settings and returns only validated business calls", async () => {
    respond([search, searchResult(), call, { ...call, id: "toolu_second", input: { count: 5 } }, conclusion]);
    const value = input({ preferences: { model, reflection: "deep" } });
    const decision = await createRealClaudeClient({ modelCatalog: [qualified] }).decide(value);
    expect(decision).toStrictEqual({ summary: conclusion.text, toolCalls: [
      { tool: call.name, params: { count: 3 } }, { tool: call.name, params: { count: 5 } },
    ], requiresApproval: false, mock: false });
    const request = sent();
    expect(request).toMatchObject({ model, max_tokens: 8192, thinking: { type: "enabled", budget_tokens: 7168 } });
    expect(request.tools).toContainEqual({ name: searchName, type: "tool_search_tool_bm25_20251119" });
    expect(request.tools.filter(tool => tool.name !== searchName)).toStrictEqual(tools.map(tool => ({
      name: tool.name, description: tool.description, input_schema: tool.inputSchema, defer_loading: true,
    })));
    expect(onUsage).toHaveBeenCalledOnce();
    expect(onUsage.mock.calls[0][0]).toMatchObject({ requestedModel: model, responseModel: model, inputTokens: 37, outputTokens: 11 });
    expect(transport).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });

  const businessInputs = [
    ["supabase_select", { table: "partner_prospects", filters: { status: "identified" }, limit: 3 }],
    ["supabase_upsert", { table: "partner_prospects", row: { name: "Synthetic prospect" } }],
    ["gmail_create_draft", { threadId: "synthetic-thread", to: "test@example.invalid", subject: "Test", body: "Fixture" }],
    ["gmail_send", { to: "test@example.invalid", subject: "Test", body: "Fixture" }],
    ["calendar_create_event", { title: "Test", startIso: "2026-12-03T10:00:00Z", endIso: "2026-12-03T10:30:00Z" }],
    ["generate_pdf", { title: "Test", paragraphs: ["Fixture"], fileName: "fixture.pdf" }],
    ["web_search", { query: "dataset", include_domains: ["example.invalid"] }],
    ["knowledge_search", { query: "dataset", sources: ["crossref"] }],
    ["quantum_simulate", { qubits: 1, gates: [{ gate: "H", target: 0 }] }],
    ["qualify_resolution", { caseId: "test-case", snapshotRevision: 1, asOf: "2026-12-03T10:00:00Z", domains: [], sources: [] }],
    ["send_notification", { title: "Test", body: "Fixture" }],
  ] as const;
  it.each(businessInputs)("checks %s against the real worker registry before handing back its business call", async (name, params) => {
    const offered = Object.values(CUSTOM_AGENT_TOOLS);
    expect(offered).toHaveLength(businessInputs.length);
    respond([search, searchResult([name]), { ...call, name, input: params }]);
    const decision = await createRealClaudeClient({ modelCatalog: [qualified] }).decide(input({ tools: offered }));
    expect(decision.toolCalls).toStrictEqual([{ tool: name, params }]);
    const deferred = sent().tools.filter(tool => tool.name !== searchName);
    expect(deferred).toStrictEqual(offered.map(tool => ({
      name: tool.name, description: tool.description, input_schema: tool.inputSchema, defer_loading: true,
    })));
    expect(transport).toHaveBeenCalledOnce();
  });

  it("rejects the complete batch if a discovered business tool supplies an invalid nested quantum gate", async () => {
    respond([search, searchResult(["knowledge_search", "quantum_simulate"]),
      { ...call, name: "knowledge_search", input: { query: "dataset", sources: ["crossref"] } },
      { ...call, id: "toolu_invalid", name: "quantum_simulate", input: { qubits: 1, gates: [{ gate: "H", target: "invalid" }] } }]);
    await expect(createRealClaudeClient({ modelCatalog: [qualified] }).decide(input({ tools: Object.values(CUSTOM_AGENT_TOOLS) })))
      .rejects.toThrow();
    expect(onUsage).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledOnce();
  });

  it("cannot discover a real registry tool outside this agent’s authorized catalogue", async () => {
    const offered = Object.values(CUSTOM_AGENT_TOOLS).filter(tool => tool.name !== "gmail_send");
    respond([search, searchResult(["gmail_send"]), { ...call, name: "gmail_send", input: businessInputs[3][1] }]);
    await expect(createRealClaudeClient({ modelCatalog: [qualified] }).decide(input({ tools: offered }))).rejects.toThrow();
    expect(sent().tools.some(tool => tool.name === "gmail_send")).toBe(false);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("honors the server-configured exact model profile on the normal worker client", async () => {
    vi.stubEnv("KARTA_MODEL_PROFILES_JSON", JSON.stringify([qualified]));
    respond([search, searchResult(), call]);
    const decision = await createRealClaudeClient().decide(input());
    expect(decision.toolCalls).toEqual([{ tool: call.name, params: call.input }]);
    expect(sent().tools).toContainEqual({ name: searchName, type: "tool_search_tool_bm25_20251119" });
  });

  it("does not let user context qualify a model", async () => {
    respond([call]);
    const result = await createRealClaudeClient().decide(input({ context: { toolSearch: true, modelCatalog: [qualified] } }));
    expect(result.toolCalls).toEqual([{ tool: call.name, params: call.input }]);
    expect(sent().tools.every(tool => !("defer_loading" in tool))).toBe(true);
  });

  it("preserves a business tool whose name coincides with the server search tool", async () => {
    const businessTool = { ...tools[4], name: searchName };
    const offered = [...tools.slice(0, 9), businessTool];
    respond([{ ...call, name: searchName }]);
    const result = await createRealClaudeClient({ modelCatalog: [qualified] }).decide(input({ tools: offered }));
    expect(sent().tools).toHaveLength(10);
    expect(sent().tools.filter(tool => tool.name === searchName)).toStrictEqual([{
      name: searchName, description: businessTool.description, input_schema: businessTool.inputSchema, strict: true,
    }]);
    expect(result.toolCalls).toEqual([{ tool: searchName, params: call.input }]);
  });

  it.each([false, "true", null, undefined])("rejects non-qualifying profile values %j", value => {
    expect(() => normalizeModelCatalog([{ ...profile, toolSearch: value }])).toThrow();
    expect(transport).not.toHaveBeenCalled();
  });

  it("never invokes an accessor to establish model qualification", () => {
    const getter = vi.fn(() => true);
    const accessor = Object.defineProperty({ ...profile }, "toolSearch", { get: getter, enumerable: true });
    expect(() => normalizeModelCatalog([accessor])).toThrow();
    expect(getter).not.toHaveBeenCalled();
  });

  it("does not activate or read an inherited search capability", async () => {
    const getter = vi.fn(() => true);
    const original = Object.getOwnPropertyDescriptor(Object.prototype, "toolSearch");
    try {
      Object.defineProperty(Object.prototype, "toolSearch", { configurable: true, get: getter });
      respond([call]);
      const result = await createRealClaudeClient({ modelCatalog: [profile] }).decide(input());
      expect(result.toolCalls).toEqual([{ tool: call.name, params: call.input }]);
      expect(sent().tools.every(tool => !("defer_loading" in tool))).toBe(true);
      expect(getter).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(Object.prototype, "toolSearch", original);
      else Reflect.deleteProperty(Object.prototype, "toolSearch");
    }
  });

  it("accepts the explicit search result budget at its boundary", async () => {
    respond([{ ...search, input: { query: "dataset", limit: 6 } },
      searchResult(tools.slice(0, 6).map(tool => tool.name)), call]);
    await expect(createRealClaudeClient({ modelCatalog: [qualified] }).decide(input()))
      .resolves.toMatchObject({ toolCalls: [{ tool: call.name, params: call.input }] });
  });

  it("accepts an empty search with a final explanation", async () => {
    respond([search, searchResult([]), conclusion], "end_turn");
    await expect(createRealClaudeClient({ modelCatalog: [qualified] }).decide(input()))
      .resolves.toMatchObject({ summary: conclusion.text, toolCalls: [] });
  });

  it.each([
    { label: "nine distinct tools plus repetition", catalog: [qualified], offered: [...tools.slice(0, 9), tools[0]] },
    { label: "unqualified selected model", catalog: [profile, { ...qualified, model: "other" }], offered: tools },
    { label: "compatible gateway", catalog: [qualified], offered: tools, baseURL: "https://gateway.invalid" },
  ])("uses the original direct contract for $label", async ({ catalog, offered, baseURL }) => {
    vi.stubEnv("ANTHROPIC_BASE_URL", baseURL);
    respond([call]);
    await expect(createRealClaudeClient({ modelCatalog: catalog }).decide(input({ tools: offered })))
      .resolves.toMatchObject({ toolCalls: [{ tool: call.name, params: call.input }] });
    expect(sent().tools).toStrictEqual([...new Set(offered)].map(tool => ({
      name: tool.name, description: tool.description, input_schema: tool.inputSchema, strict: true,
    })));
  });

  it("preserves the local LM Studio transport", async () => {
    transport.mockResolvedValueOnce(Response.json({ models: [{
      key: "local-base", type: "llm", format: "gguf", loaded_instances: [{ id: model }],
      capabilities: { trained_for_tool_use: true },
    }] }));
    respond([call]);
    const result = await createRealClaudeClient({ modelCatalog: [qualified], lmStudio: { model } }).decide(input());
    expect(result.toolCalls).toStrictEqual([{ tool: call.name, params: call.input }]);
    expect(sent().tools).toHaveLength(10);
    expect(sent().tools.every(tool => !("defer_loading" in tool))).toBe(true);
  });

  it("keeps qualified programmatic reads on their existing execution path", async () => {
    const readers = tools.map(tool => ({ ...tool, programmaticRead: true as const }));
    const beforeRequest = vi.fn(async () => {});
    respond([conclusion], "end_turn");
    const result = await createRealClaudeClient({ modelCatalog: [{ ...qualified, programmaticToolCalling: true }] })
      .decide(input({ tools: readers, programmaticReads: { toolNames: readers.map(tool => tool.name), beforeRequest, execute } }));
    expect(result.summary).toBe(conclusion.text);
    expect(beforeRequest).toHaveBeenCalledOnce();
    expect(sent().tools).toContainEqual({ type: "code_execution_20260120", name: "code_execution" });
    expect(sent().tools.every(tool => tool.name !== searchName && !("defer_loading" in tool))).toBe(true);
  });

  it.each([
    { label: "non-string search", blocks: [{ ...search, input: { query: 2 } }, searchResult(), call] },
    { label: "search over 500 characters", blocks: [{ ...search, input: { query: "a".repeat(501) } }, searchResult(), call] },
    { label: "blank search", blocks: [{ ...search, input: { query: "  " } }, searchResult(), call] },
    { label: "out-of-range limit", blocks: [{ ...search, input: { query: "dataset", limit: 10_001 } }, searchResult(), call] },
    { label: "fractional limit", blocks: [{ ...search, input: { query: "dataset", limit: 2.1 } }, searchResult(), call] },
    { label: "too many references by default", blocks: [search, searchResult(tools.slice(0, 6).map(tool => tool.name)), call] },
    { label: "too many references after explicit limit", blocks: [{ ...search, input: { query: "dataset", limit: 1 } },
      searchResult(["reader_4", "reader_5"]), call] },
    { label: "call with no prior reference", blocks: [call] },
    { label: "call before its discovery", blocks: [search, call, searchResult()] },
    { label: "call outside the returned references", blocks: [search, searchResult(["reader_5"]), call] },
    { label: "reference outside the authorized catalogue", blocks: [search, searchResult(["unknown"]), conclusion], stop: "end_turn" },
    { label: "unmatched result", blocks: [searchResult(), call] },
    { label: "unclosed search", blocks: [search, conclusion], stop: "end_turn" },
    { label: "replayed result", blocks: [search, searchResult(), searchResult(), call] },
    { label: "reused search id", blocks: [search, searchResult(), search, searchResult(), call] },
    { label: "mismatched result id", blocks: [search, searchResult(undefined, "srvtoolu_other"), call] },
    { label: "business call sharing a server id", blocks: [search, searchResult(), { ...call, id: search.id }] },
    { label: "server search failure", blocks: [search, { ...searchResult(), content: {
      type: "tool_search_tool_result_error", error_code: "unavailable",
    } }, conclusion], stop: "end_turn" },
    { label: "different server tool", blocks: [{ ...search, name: "web_search" }, searchResult(), call] },
    { label: "invalid business arguments", blocks: [search, searchResult(), { ...call, input: { count: 0 } }] },
    { label: "incomplete response", blocks: [search, searchResult(), call], stop: "max_tokens" },
    { label: "substituted model", blocks: [search, searchResult(), call], responseModel: "unqualified-model" },
  ])("rejects $label before releasing any actions and keeps the usage receipt", async ({ blocks, stop, responseModel }) => {
    respond(blocks, stop, responseModel);
    await expect(createRealClaudeClient({ modelCatalog: [qualified] }).decide(input())).rejects.toThrow();
    expect(transport).toHaveBeenCalledOnce();
    expect(onUsage).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects unsolicited server discovery on a direct request", async () => {
    respond([search, searchResult(), call]);
    await expect(createRealClaudeClient({ modelCatalog: [profile] }).decide(input())).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
});
