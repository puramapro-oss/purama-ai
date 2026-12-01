import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ read: vi.fn(), notify: vi.fn(), preferences: vi.fn(), list: vi.fn() }));
vi.mock("../src/db/supabase.js", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("https://report.invalid", "test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input) => {
      const params = new URL(String(input)).searchParams;
      const { data, error, serverLimit = 1000 } = await mocks.read(params);
      if (error) return Response.json(error, { status: 400 });
      const cursor = params.get("id")?.replace(/^gt\./, "") ?? "";
      const limit = Math.min(Number(params.get("limit") ?? serverLimit), serverLimit);
      const rows = data.map((item: object, index: number) => ({
        id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, ...item,
      })).filter((item: { id: string }) => item.id > cursor);
      return Response.json(rows.slice(0, limit));
    } },
  });
  return { supabase: client };
});
vi.mock("../src/engine/notify.js", () => ({ notify: mocks.notify }));
vi.mock("../src/routines/store.js", () => ({ routineStore: { preferences: mocks.preferences, list: mocks.list } }));
import { runDailyReport } from "../src/scheduler/dailyReport.js";
import { OWNER, REQUEST, routineFixture } from "./routineFixtures.js";
const row = (overrides = {}) => ({ user_id: OWNER, agent_type: "email", status: "success", mode: "live", claude_mock: false, ...overrides });
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("IAO_ROUTINES_ENABLED", "false");
  mocks.read.mockResolvedValue({ data: [row()], error: null }); mocks.notify.mockResolvedValue(undefined);
  mocks.preferences.mockResolvedValue(null); mocks.list.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());
describe("legacy daily digest regression and routine coexistence", () => {
  it("does not double count simulations or mock decisions as real successes", async () => {
    mocks.read.mockResolvedValue({ data: [row(), row({ mode: "simulation" }), row({ claude_mock: true }), row({ status: "simulated" }),
      row({ status: "error", mode: "simulation" }), row({ status: "awaiting_approval" }), row({ status: "skipped" })], error: null });
    await runDailyReport(); const body = mocks.notify.mock.calls[0][0].body;
    expect(body).toContain("7 cycle(s) enregistré(s)"); expect(body).toContain("1 réussi(s) hors simulation");
    expect(body).toContain("3 simulé(s)"); expect(body).toContain("1 en erreur"); expect(body).toContain("1 ignoré(s)");
  });
  it("retains unclassified work as an explicit other status", async () => {
    mocks.read.mockResolvedValue({ data: [row({ status: "running" }), row({ status: "partial" })], error: null });
    await runDailyReport(); expect(mocks.notify.mock.calls[0][0].body).toContain("2 en cours ou de statut à vérifier");
  });
  it("continues other users after a notification outcome is uncertain, without retrying", async () => {
    mocks.read.mockResolvedValue({ data: [row(), row({ user_id: REQUEST })], error: null });
    mocks.notify.mockRejectedValueOnce(new Error("unconfirmed"));
    await expect(runDailyReport()).rejects.toBeInstanceOf(AggregateError);
    expect(mocks.notify.mock.calls.map(call => call[0].userId)).toEqual([OWNER, REQUEST]);
  });
  it("does not invent a report after source failure", async () => {
    mocks.read.mockResolvedValue({ data: null, error: { message: "private-error" } });
    await expect(runDailyReport()).rejects.not.toThrow("private-error"); expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("honors the existing daily-report opt out", async () => {
    mocks.preferences.mockResolvedValue({ daily_report_enabled: false }); await runDailyReport(); expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("honors the existing email opt out while retaining the written in-app report", async () => {
    mocks.preferences.mockResolvedValue({ email_enabled: false }); await runDailyReport();
    expect(mocks.notify.mock.calls[0][0].channels).toEqual(["in_app"]);
  });
  it("fails closed on an unreadable preference while continuing another user", async () => {
    mocks.read.mockResolvedValue({ data: [row(), row({ user_id: REQUEST })], error: null }); mocks.preferences.mockRejectedValueOnce(new Error("unavailable"));
    await expect(runDailyReport()).rejects.toThrow(); expect(mocks.notify).toHaveBeenCalledOnce();
    expect(mocks.notify.mock.calls[0][0].userId).toBe(REQUEST);
  });
  it.each([true, false])("does not reactivate the generic digest when a custom recurring routine enabled=%s exists", async enabled => {
    vi.stubEnv("IAO_ROUTINES_ENABLED", "true"); const routine = routineFixture(); routine.config.enabled = enabled;
    mocks.list.mockResolvedValue([routine]); await runDailyReport(); expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("retains the generic digest when only an event routine exists", async () => {
    vi.stubEnv("IAO_ROUTINES_ENABLED", "true"); const routine = routineFixture(); routine.config.schedule = { kind: "event", event: "blocked", timezone: "Europe/Paris" };
    mocks.list.mockResolvedValue([routine]); await runDailyReport(); expect(mocks.notify).toHaveBeenCalledOnce();
  });
  it("stops after a preference read that crossed shutdown", async () => {
    let active = true; mocks.preferences.mockImplementation(async () => { active = false; return null; });
    await runDailyReport(() => active); expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("does nothing for an empty activity period", async () => {
    mocks.read.mockResolvedValue({ data: [], error: null }); await runDailyReport(); expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("includes owners and totals beyond the database row ceiling in a fixed 24-hour window", async () => {
    const data = [row(), row({ status: "error" }), row(), row({ user_id: REQUEST })];
    mocks.read.mockResolvedValue({ data, error: null, serverLimit: 2 });
    await runDailyReport();
    expect(mocks.notify.mock.calls.map(([notice]) => notice.userId)).toEqual([OWNER, REQUEST]);
    expect(mocks.notify.mock.calls[0][0].body).toContain("3 cycle(s) enregistré(s)");
    expect(mocks.notify.mock.calls[0][0].body).toContain("2 réussi(s) hors simulation, 1 en erreur");
    const queries = mocks.read.mock.calls.map(([params]) => params as URLSearchParams);
    expect(queries).toHaveLength(3);
    expect(queries.map(params => params.get("id"))).toEqual([null,
      "gt.00000000-0000-4000-8000-000000000002", "gt.00000000-0000-4000-8000-000000000004"]);
    const bounds = queries[0].getAll("started_at");
    expect(bounds).toHaveLength(2);
    expect(Date.parse(bounds[1].replace(/^lt\./, "")) - Date.parse(bounds[0].replace(/^gte\./, "")))
      .toBe(24 * 60 * 60 * 1000);
    for (const query of queries) {
      expect(query.get("order")).toBe("id.asc");
      expect(query.getAll("started_at")).toEqual(bounds);
    }
  });
  it("sends no incomplete digests if a later page fails", async () => {
    mocks.read.mockResolvedValueOnce({ data: [row()], error: null })
      .mockResolvedValue({ data: null, error: { message: "private-error" } });
    await expect(runDailyReport()).rejects.toThrow("données indisponibles");
    expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("stops reading before the next page on shutdown", async () => {
    let active = true;
    mocks.read.mockImplementation(async () => {
      active = false;
      return { data: [row()], error: null };
    });
    await runDailyReport(() => active);
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
