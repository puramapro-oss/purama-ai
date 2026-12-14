import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { partnerAgent } from "../src/agents/partnerAgent.js";

vi.mock("../src/queue/queues.js", () => ({ enqueueAgentCycle: vi.fn() }));

const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
let db: PGlite;

function prospect(number: number, userId = owner, status = "identified") {
  return {
    id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
    name: `Atelier ${number}`, email: `contact${number}@example.invalid`, niche: "formation",
    ai_score: number === 1000 ? null : number >= 996 ? 99 : number % 90,
    user_id: userId, status,
  };
}

// Only the transport is replaced. Translate the SDK's actual GET query into a
// read on the fixture database, preserving projection, filters, sort and LIMIT.
async function readFixture(url: URL) {
  const table = url.pathname.split("/").pop();
  const query = url.searchParams;
  if (table === "partner_agent_config") {
    expect(query.get("user_id")).toBe(`eq.${owner}`);
    return [{ is_active: true, target_niches: ["formation"], daily_outreach_limit: 3 }];
  }
  expect(table).toBe("partner_prospects");
  expect(query.get("select")).toBe("id,name,email,niche,ai_score");
  const terms = (query.get("order") ?? "").split(",");
  const sort: Record<string, string> = {
    "ai_score.desc": "ai_score DESC", "ai_score.desc.nullslast": "ai_score DESC NULLS LAST", "id.asc": "id ASC",
  };
  const order = terms.map(term => {
    if (!Object.hasOwn(sort, term)) throw new Error("Unexpected sort term");
    return sort[term];
  }).join(", ");
  expect(query.get("user_id")).toBe(`eq.${owner}`);
  expect(query.get("status")).toBe("eq.identified");
  expect(query.get("limit")).toBe("3");
  return (await db.query(
    `SELECT id,name,email,niche,ai_score FROM prospects WHERE user_id=$1 AND status=$2 ORDER BY ${order} LIMIT $3`,
    [query.get("user_id")!.slice(3), query.get("status")!.slice(3), query.get("limit")],
  )).rows;
}

beforeAll(async () => {
  db = new PGlite();
  const eligible = Array.from({ length: 1000 }, (_, index) => prospect(1000 - index));
  const rows = [
    ...eligible, { ...prospect(1001, other), ai_score: 100 }, { ...prospect(1002, owner, "rejected"), ai_score: 100 },
  ];
  await db.exec("CREATE TABLE prospects(id uuid, name text, email text, niche text, ai_score integer, user_id uuid, status text)");
  await db.query("INSERT INTO prospects SELECT * FROM json_populate_recordset(NULL::prospects, $1::json)", [JSON.stringify(rows)]);
});
afterAll(async () => { await db?.close(); });

it("returns the owner's three highest scored identified prospects, resolving ties before the limit", async () => {
  const requests: URL[] = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    expect(init?.method).toBe("GET");
    const url = new URL(String(input));
    requests.push(url);
    return Response.json(await readFixture(url));
  });
  try {
    const result = await partnerAgent.buildContext(owner, { type: "manual", source: "test" });
    // The four eligible rows scoring 99 were inserted in reverse id order. A
    // missing score and two ineligible rows would outrank them in a naive read.
    const expected = [996, 997, 998].map(number => {
      const { id, name, email, niche, ai_score } = prospect(number);
      return { id, name, email, niche, ai_score };
    });
    expect(result).toEqual({ targetNiches: ["formation"], dailyOutreachLimit: 3, newProspects: expected });
    expect(requests).toHaveLength(2);
    expect(requests[1].searchParams.get("order")).toBe("ai_score.desc.nullslast,id.asc");
  } finally {
    fetch.mockRestore();
  }
});
