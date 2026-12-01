import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  normalizeChefCapabilitySelection, resolveChefCapabilities,
  type ChefCapabilityBinding, type ChefCapabilityContext, type ChefCapabilityDescriptor,
} from "../src/chef/capability-selection.js";
import type { TrustedWebAccessContext } from "../src/lib/web-capability-plan.js";

const NOW = 2_000_000;
const BINDING: ChefCapabilityBinding = {
  userId: "recovery-owner", missionId: "recovery-mission", taskId: "recovery-task", briefHash: "b".repeat(64),
};
const skill = (id: string, provides: string[], cost: number, extra: Partial<ChefCapabilityDescriptor> = {}): ChefCapabilityDescriptor => ({
  id, kind: "skill", version: "1.0.0", provides, requires: [],
  qualified: true, available: true, authorized: true, quality: 1, estimatedCostMicros: cost, ...extra,
});
const resolve = (capabilities: ChefCapabilityDescriptor[], needs: string[], budget: number, maxSelected: number,
  extra: { mode?: "auto" | "manual"; selectedIds?: string[]; excludedIds?: string[] } = {}) => {
  const selection = normalizeChefCapabilitySelection({ mode: "auto", needs, maxSelected, ...extra });
  const context: ChefCapabilityContext = {
    binding: BINDING, observedAtMs: NOW - 100, validUntilMs: NOW + 1000,
    remainingBudgetMicros: budget, capabilities,
  };
  return resolveChefCapabilities(selection, context, BINDING, NOW);
};
const ids = (result: ReturnType<typeof resolve>): string[] => result.selected.map(item => item.id);
const budgetFixture = (): ChefCapabilityDescriptor[] => [
  skill("bundle", ["a", "b"], 5), skill("a-only", ["a"], 1),
  skill("b-only", ["b"], 1), skill("c-only", ["c"], 4),
];

describe("CHEF selection recovers a feasible capability combination", () => {
  it("finds the affordable combination after the broadest candidate consumes too much budget", () => {
    const result = resolve(budgetFixture(), ["a", "b", "c"], 6, 3);
    expect(result).toMatchObject({ status: "ready", estimatedCostMicros: 6 });
    expect(ids(result)).toEqual(["a-only", "b-only", "c-only"]);
  });

  it("finds the two-capability solution after a broad candidate and its dependency exhaust the slots", () => {
    const capabilities = [
      skill("A", ["a", "b", "c"], 0, { requires: ["base"] }), skill("base", [], 0),
      skill("B", ["a", "b"], 0), skill("C", ["c", "d"], 0),
    ];
    const result = resolve(capabilities, ["a", "b", "c", "d"], 100, 2);
    expect(result).toMatchObject({ status: "ready", estimatedCostMicros: 0 });
    expect(ids(result)).toEqual(["B", "C"]);
  });

  it("counts a shared dependency once when recovering both budget and capacity", () => {
    const capabilities = [
      skill("A", ["a", "b", "c"], 3, { requires: ["legacy-base"] }), skill("legacy-base", [], 0),
      skill("B", ["a", "b"], 1, { requires: ["shared"] }),
      skill("C", ["c", "d"], 1, { requires: ["shared"] }), skill("shared", [], 1),
    ];
    const result = resolve(capabilities, ["a", "b", "c", "d"], 3, 3);
    expect(result).toMatchObject({ status: "ready", estimatedCostMicros: 3 });
    expect(ids(result)).toEqual(["B", "C", "shared"]);
  });

  it("produces the same recovered plan and hash regardless of catalog or needs order", () => {
    const capabilities = budgetFixture();
    const expected = resolve(capabilities, ["a", "b", "c"], 6, 3);
    expect(expected.status).toBe("ready");
    const permutations = [
      [...capabilities].reverse(),
      [capabilities[2], capabilities[0], capabilities[3], capabilities[1]],
      capabilities.map(item => ({ ...item, provides: [...item.provides].reverse() })),
    ];
    for (const candidate of permutations) {
      expect(resolve(candidate, ["c", "a", "b"], 6, 3)).toEqual(expected);
    }
  });

  it("does not change a manual choice or silently add its missing coverage", () => {
    const capabilities = budgetFixture();
    expect(resolve(capabilities, ["a", "b", "c"], 6, 3, { mode: "manual", selectedIds: ["bundle"] }))
      .toMatchObject({ status: "blocked", reason: "needs_uncovered", selected: [] });
    const manual = resolve(capabilities, ["a", "b", "c"], 6, 3,
      { mode: "manual", selectedIds: ["a-only", "b-only", "c-only"] });
    expect(manual).toMatchObject({ status: "ready", reason: "manual_selection", estimatedCostMicros: 6 });
    expect(ids(manual)).toEqual(["a-only", "b-only", "c-only"]);
  });

  it("does not reuse an excluded alternative to escape an affordable-plan failure", () => {
    expect(resolve(budgetFixture(), ["a", "b", "c"], 6, 3, { excludedIds: ["a-only"] }))
      .toMatchObject({ status: "blocked", selected: [], estimatedCostMicros: null });
  });

  it.each(["available", "authorized", "qualified"] as const)(
    "does not recover through an alternative whose %s flag is false", field => {
      const capabilities = budgetFixture();
      capabilities[1][field] = false;
      expect(resolve(capabilities, ["a", "b", "c"], 6, 3))
        .toMatchObject({ status: "blocked", selected: [], estimatedCostMicros: null });
    },
  );

  it("does not treat the unknown cost of a fallback capability as zero", () => {
    const capabilities = budgetFixture();
    capabilities[1].estimatedCostMicros = null;
    expect(resolve(capabilities, ["a", "b", "c"], 6, 3))
      .toMatchObject({ status: "blocked", selected: [], estimatedCostMicros: null });
  });

  it("does not expose an incomplete recovered plan when a need is impossible", () => {
    expect(resolve(budgetFixture(), ["a", "b", "c", "missing"], 6, 3))
      .toMatchObject({ status: "blocked", selected: [], estimatedCostMicros: null });
  });
});

const webConnector = (id = "z-web", requires = ["base"]): ChefCapabilityDescriptor => {
  const intent = { serviceId: "documentation", action: "read" as const, operationId: `${BINDING.taskId}:${id}` };
  const binding = { ...intent, userId: BINDING.userId, accountId: null };
  const context: TrustedWebAccessContext = {
    binding, observedAtMs: NOW - 100, validUntilMs: NOW + 1000,
    authorization: { state: "granted", expiresAtMs: NOW + 1000, allowedActions: ["read"] },
    account: { state: "missing", challenge: "none" },
    operation: { state: "not_started", receiptVerified: false }, remainingBudgetMicros: 100,
    routes: { official_api: {
      binding, available: true, policy: "allowed", allowedActions: ["read"],
      credential: "not_required", credentialExpiresAtMs: null,
      checkedAtMs: NOW - 100, validUntilMs: NOW + 1000, estimatedCostMicros: 1,
    } },
  };
  return skill(id, ["code"], 1, {
    kind: "connector", requires, webAccess: { intent, userId: BINDING.userId, context },
  });
};

describe("CHEF terminal web decisions survive dependency obstacles", () => {
  it.each([
    ["revoked", "connector_authorization_revoked"],
    ["policy", "connector_route_policy_denied"],
    ["uncertain", "connector_previous_effect_uncertain"],
  ] as const)("does not hide a %s refusal behind an unavailable dependency", (failure, expectedReason) => {
    const candidate = webConnector();
    const web = candidate.webAccess!.context as TrustedWebAccessContext;
    if (failure === "revoked") web.authorization.state = "revoked";
    if (failure === "policy") web.routes.official_api!.policy = "denied";
    if (failure === "uncertain") web.operation.state = "uncertain";
    const alternative = skill("alternative", ["code"], 0);
    const reference = resolve([alternative, skill("base", [], 0), candidate], ["code"], 100, 4);
    expect(reference).toMatchObject({ status: "blocked", reason: expectedReason, selected: [] });
    const result = resolve([alternative, skill("base", [], 0, { available: false }), candidate], ["code"], 100, 4);
    expect(result).toMatchObject({ status: "blocked", reason: expectedReason, selected: [] });
  });

  it.each(["qualified", "authorized"] as const)(
    "does not hide revocation behind a dependency whose %s flag is false", field => {
      const candidate = webConnector();
      (candidate.webAccess!.context as TrustedWebAccessContext).authorization.state = "revoked";
      expect(resolve([
        skill("alternative", ["code"], 0), skill("base", [], 0, { [field]: false }), candidate,
      ], ["code"], 100, 4)).toMatchObject({ status: "blocked", reason: "connector_authorization_revoked", selected: [] });
    },
  );

  it("does not hide a terminal parent refusal behind an earlier connector's expired credentials", () => {
    const dependency = webConnector("a-web", []);
    dependency.provides = [];
    (dependency.webAccess!.context as TrustedWebAccessContext).routes.official_api!.credential = "expired";
    const candidate = webConnector("z-web", ["a-web"]);
    (candidate.webAccess!.context as TrustedWebAccessContext).authorization.state = "revoked";
    expect(resolve([skill("alternative", ["code"], 0), dependency, candidate], ["code"], 100, 4))
      .toMatchObject({ status: "blocked", reason: "connector_authorization_revoked", selected: [] });
  });

  it("allows the alternative when a connector dependency expires without any terminal refusal", () => {
    const dependency = webConnector("a-web", []);
    dependency.provides = [];
    (dependency.webAccess!.context as TrustedWebAccessContext).routes.official_api!.credential = "expired";
    const candidate = webConnector("z-web", ["a-web"]);
    const result = resolve([skill("alternative", ["code"], 0), dependency, candidate], ["code"], 100, 4);
    expect(result.status).toBe("ready");
    expect(ids(result)).toEqual(["alternative"]);
  });

  it.each(["credentials_expired", "context_stale", "no_route"] as const)(
    "still allows an authorized alternative after the technical obstacle %s", failure => {
      const candidate = webConnector();
      const web = candidate.webAccess!.context as TrustedWebAccessContext;
      if (failure === "credentials_expired") web.routes.official_api!.credential = "expired";
      if (failure === "context_stale") web.validUntilMs = NOW;
      if (failure === "no_route") web.routes = {};
      const result = resolve([
        skill("alternative", ["code"], 0), skill("base", [], 0, { available: false }), candidate,
      ], ["code"], 100, 4);
      expect(result.status).toBe("ready");
      expect(ids(result)).toEqual(["alternative"]);
    },
  );

  it("does not evaluate a revoked connector unrelated to the task", () => {
    const candidate = webConnector();
    candidate.provides = ["unrelated"];
    (candidate.webAccess!.context as TrustedWebAccessContext).authorization.state = "revoked";
    const result = resolve([
      skill("alternative", ["code"], 0), skill("base", [], 0, { available: false }), candidate,
    ], ["code"], 100, 4);
    expect(result.status).toBe("ready");
    expect(ids(result)).toEqual(["alternative"]);
  });

  it("keeps explicitly excluded capability paths outside candidate admission", () => {
    const candidate = webConnector();
    (candidate.webAccess!.context as TrustedWebAccessContext).authorization.state = "revoked";
    const capabilities = [skill("alternative", ["code"], 0), skill("base", [], 0), candidate];
    for (const excludedIds of [["z-web"], ["base"]]) {
      const result = resolve(capabilities, ["code"], 100, 4, { excludedIds });
      expect(result.status).toBe("ready");
      expect(ids(result)).toEqual(["alternative"]);
    }
  });
});

describe("CHEF capability selection against an independent finite oracle", () => {
  it("finds feasible small catalogs and returns only permitted complete selections", () => {
    const names = ["a", "b", "c", "d"];
    const row = fc.record({
      providesMask: fc.integer({ min: 0, max: 15 }),
      requiresMask: fc.integer({ min: 0, max: 127 }),
      cost: fc.integer({ min: 0, max: 10 }), quality: fc.integer({ min: 0, max: 10 }),
      state: fc.constantFrom("ready", "ready", "ready", "ready", "unavailable", "unqualified", "unauthorized"),
      excluded: fc.constantFrom(false, false, false, true),
    });
    fc.assert(fc.property(
      fc.array(row, { maxLength: 7 }), fc.subarray(names, { minLength: 1 }),
      fc.integer({ min: 0, max: 30 }), fc.integer({ min: 1, max: 5 }),
      (rows, needs, budget, maxSelected) => {
        const capabilities = rows.map((item, index) => skill(`cap-${index}`,
          names.filter((_, bit) => Boolean(item.providesMask & (1 << bit))), item.cost, {
            requires: rows.slice(0, index).flatMap((_, dependency) =>
              item.requiresMask & (1 << dependency) ? [`cap-${dependency}`] : []),
            quality: item.quality / 10, available: item.state !== "unavailable",
            qualified: item.state !== "unqualified", authorized: item.state !== "unauthorized",
          }));
        const excludedIds = rows.flatMap((item, index) => item.excluded ? [`cap-${index}`] : []);
        // Independent oracle: enumerate all subsets of at most seven objects.
        // This does not reproduce the resolver's greedy or recovery traversal.
        const admissible = (selected: ChefCapabilityDescriptor[]): boolean => {
          const selectedIds = new Set(selected.map(item => item.id));
          return selected.length <= maxSelected
            && selected.every(item => item.available && item.authorized && item.qualified && !excludedIds.includes(item.id))
            && selected.every(item => item.requires.every(dependency => selectedIds.has(dependency)))
            && selected.reduce((cost, item) => cost + item.estimatedCostMicros!, 0) <= budget
            && needs.every(need => selected.some(item => item.provides.includes(need)));
        };
        const exists = Array.from({ length: 1 << capabilities.length }, (_, mask) =>
          capabilities.filter((_, bit) => Boolean(mask & (1 << bit)))).some(admissible);
        const result = resolve(capabilities, needs, budget, maxSelected, { excludedIds });
        expect(result.status === "ready").toBe(exists);
        if (result.status === "ready") {
          const selected = result.selected.map(item => capabilities.find(candidate => candidate.id === item.id)!);
          expect(selected.every(Boolean)).toBe(true);
          expect(new Set(ids(result)).size).toBe(selected.length);
          expect(admissible(selected)).toBe(true);
          expect(result.estimatedCostMicros).toBe(selected.reduce((cost, item) => cost + item.estimatedCostMicros!, 0));
        } else {
          expect(result.selected).toEqual([]);
          expect(result.estimatedCostMicros).toBeNull();
        }
        const permuted = resolve([...capabilities].reverse().map(item => ({
          ...item, requires: [...item.requires].reverse(), provides: [...item.provides].reverse(),
        })), [...needs].reverse(), budget, maxSelected, { excludedIds: [...excludedIds].reverse() });
        expect(permuted).toEqual(result);
      },
    ), { seed: 20261128, numRuns: 200 });
  });
});
