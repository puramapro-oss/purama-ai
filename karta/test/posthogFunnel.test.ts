import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { posthogFunnelTool as tool } from "../src/tools/posthog-funnel.js";

const owner = "aaaaaaaa-1111-4111-8111-111111111111";
const ctx = { userId: owner, agentType: "maitre-des-publicites", mode: "live" } as const;
const cachedAt = "2026-01-01T15:00:00.123Z";
const fetcher = vi.fn<typeof fetch>();

function receipt() {
  const events = ["add_to_cart", "private.person@example.test"];
  return {
    id: 29, deleted: false, is_cached: true, last_refresh: cachedAt,
    name: "PRIVATE_INSIGHT_TITLE", created_by: { email: "SECRET_PERSON@example.test" },
    query: { kind: "InsightVizNode", source: {
      kind: "FunnelsQuery", dateRange: { date_from: "-7d" },
      series: events.map(event => ({ kind: "EventsNode", event })),
    } },
    result: events.map((action_id, order) => ({
      action_id, order, count: order === 0 ? 120 : 48, type: "events", people: [],
      custom_name: "PRIVATE_STEP_NAME", debug_data: "PRIVATE_DEBUG",
    })),
  };
}

beforeEach(() => {
  vi.stubEnv("KARTA_POSTHOG_OWNER_ID", owner);
  vi.stubEnv("KARTA_POSTHOG_REGION", "eu");
  vi.stubEnv("KARTA_POSTHOG_PROJECT_ID", "18");
  vi.stubEnv("KARTA_POSTHOG_INSIGHT_ID", "29");
  vi.stubEnv("KARTA_POSTHOG_API_KEY", "phx_test_key");
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("PostHog cached funnel read", () => {
  it.each(["eu", "us"])("reads only the configured %s cached insight and projects ordered counts", async region => {
    vi.stubEnv("KARTA_POSTHOG_REGION", region);
    fetcher.mockResolvedValue(Response.json(receipt()));
    expect(await tool.execute({}, ctx)).toEqual({
      status: "read", windowDays: 7, cachedAt,
      steps: [{ position: 1, label: "Ajout au panier", count: 120 }, { position: 2, label: "Étape 2", count: 48 }],
    });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `https://${region}.posthog.com/api/projects/18/insights/29/?refresh=force_cache`,
      { method: "GET", headers: { Authorization: "Bearer phx_test_key", Accept: "application/json" },
        redirect: "error", credentials: "omit", signal: expect.any(AbortSignal) },
    );
    expect(tool.tracePolicy).toBe("metadata_only");
  });

  it("simulates without reading the provider or requiring its credentials", async () => {
    vi.stubEnv("KARTA_POSTHOG_API_KEY", undefined);
    expect(await tool.execute({}, { ...ctx, mode: "simulation" })).toEqual({
      status: "simulated", windowDays: 7, cachedAt: null, steps: [],
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["live", "simulation"] as const)("denies wrong or malformed ownership and unauthorized agents in %s", async mode => {
    await expect(tool.execute({}, { ...ctx, mode, userId: owner.toUpperCase() })).rejects.toThrow("non autorisée");
    await expect(tool.execute({}, { ...ctx, mode, agentType: "email" })).rejects.toThrow("non autorisée");
    vi.stubEnv("KARTA_POSTHOG_OWNER_ID", "me");
    await expect(tool.execute({}, { ...ctx, mode, userId: "me" })).rejects.toThrow("non autorisée");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["userId", "url", "region", "projectId", "key", "refresh", "dateRange", "steps"])(
    "rejects model-supplied %s before transport", async key => {
      await expect(tool.execute({ [key]: "untrusted" } as never, ctx)).rejects.toThrow("invalides");
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["REGION", "other.example"], ["INSIGHT_ID", "../29"], ["PROJECT_ID", "0"],
    ["PROJECT_ID", "12/../123"], ["API_KEY", "phc_public_key"], ["API_KEY", ""],
  ])("blocks invalid server configuration %s", async (name, value) => {
    vi.stubEnv(`KARTA_POSTHOG_${name}`, value);
    await expect(tool.execute({}, ctx)).rejects.toThrow("indisponible");
    expect(fetcher).not.toHaveBeenCalled();
  });

  const incompatible: Array<[string, (r: ReturnType<typeof receipt>) => void]> = [
    ["wrong insight", r => { r.id = 300; }],
    ["deleted", r => { r.deleted = true; }],
    ["cache miss", r => { r.is_cached = false; }],
    ["partial", r => { Object.assign(r, { hasMore: true }); }],
    ["provider error", r => { Object.assign(r, { query_status: { complete: true, error: true } }); }],
    ["trend", r => { r.query.source.kind = "TrendsQuery"; }],
    ["long range", r => { r.query.source.dateRange.date_from = "-90d"; }],
    ["historical end", r => { Object.assign(r.query.source.dateRange, { date_to: "2026-01-01" }); }],
    ["group aggregation", r => { Object.assign(r.query.source, { aggregation_group_type_index: 0 }); }],
    ["extrapolated counts", r => { Object.assign(r.query.source, { samplingFactor: 0.1 }); }],
    ["long conversion window", r => { Object.assign(r.query.source, { funnelsFilter: { funnelWindowInterval: 90 } }); }],
    ["unordered", r => { Object.assign(r.query.source, { funnelsFilter: { funnelOrderType: "unordered" } }); }],
    ["breakdown", r => { Object.assign(r.query.source, { breakdownFilter: { breakdown: "email" } }); }],
    ["different event", r => { r.result[0]!.action_id = "different"; }],
    ["optional step", r => { Object.assign(r.query.source.series[0]!, { optionalInFunnel: true }); }],
    ["metrics out of order", r => { r.result[0]!.order = 1; }],
    ["negative count", r => { r.result[0]!.count = -1; }],
    ["fractional count", r => { r.result[0]!.count = 12.3; }],
    ["growing counts", r => { r.result[1]!.count = 121; }],
    ["rows missing", r => { r.result.pop(); }],
    ["individual actors", r => { Object.assign(r.result[0]!, { people: ["SECRET_ACTOR"] }); }],
    ["invalid date", r => { r.last_refresh = "2026-02-31T12:30:00Z"; }],
    ["future date", r => { r.last_refresh = "2999-01-01T12:30:00Z"; }],
  ];
  it.each(incompatible)("fails closed for %s without a refresh request", async (_label, mutate) => {
    const data = receipt(); mutate(data);
    fetcher.mockResolvedValue(Response.json(data));
    await expect(tool.execute({}, ctx)).rejects.toThrow("Entonnoir PostHog en cache indisponible ou incompatible.");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("accepts an observed zero without confusing it with a missing result", async () => {
    const data = receipt(); data.result[1]!.count = 0; fetcher.mockResolvedValue(Response.json(data));
    expect((await tool.execute({}, ctx)).steps[1]?.count).toBe(0);
  });
  it("never publishes provider errors or retries them", async () => {
    fetcher.mockResolvedValue(new Response("provider private details", { status: 401 }));
    await expect(tool.execute({}, ctx)).rejects.toThrow("Entonnoir PostHog en cache indisponible ou incompatible.");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("bounds a non-cooperative provider and closes its request", async () => {
    vi.useFakeTimers();
    fetcher.mockImplementation(() => new Promise(() => {}));
    const failure = expect(tool.execute({}, ctx)).rejects.toThrow("indisponible");
    await vi.advanceTimersByTimeAsync(5000);
    await failure;
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});
