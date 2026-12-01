import { describe, expect, it } from "vitest";
import {
  normalizeChefCapabilitySelection, resolveChefCapabilities,
  type ChefCapabilityBinding, type ChefCapabilityContext, type ChefCapabilityDescriptor,
} from "../src/chef/capability-selection.js";
import { prepareChefCapabilities } from "../src/chef/capability-runtime.js";

const NOW = 2_000_000;
const binding: ChefCapabilityBinding = {
  userId: "bounded-owner", missionId: "bounded-mission", taskId: "bounded-task", briefHash: "c".repeat(64),
};

describe("CHEF bounded capability search", () => {
  it("reports an exhausted search without a partial plan or a false impossibility claim", async () => {
    const needs = Array.from({ length: 16 }, (_, index) => `need-${String(index).padStart(2, "0")}`);
    // Every need has two alternatives. With only 15 units available, 16
    // independently paid requirements cannot all be met; the bounded recovery
    // must stop instead of traversing the entire combinatorial search space.
    const capabilities: ChefCapabilityDescriptor[] = needs.flatMap((need, index) => ["a", "b"].map(suffix => ({
      id: `skill-${String(index).padStart(2, "0")}-${suffix}`, kind: "skill" as const, version: "1.0.0",
      provides: [need], requires: [], qualified: true, available: true, authorized: true,
      quality: 1, estimatedCostMicros: 1,
    })));
    const context: ChefCapabilityContext = {
      binding, observedAtMs: NOW - 100, validUntilMs: NOW + 1000,
      remainingBudgetMicros: 15, capabilities,
    };
    const selection = normalizeChefCapabilitySelection({ mode: "auto", needs, maxSelected: 16 });
    const result = resolveChefCapabilities(selection, context, binding, NOW);
    expect(result).toMatchObject({
      status: "blocked", reason: "selection_search_limit", selected: [], estimatedCostMicros: null,
    });
    expect(resolveChefCapabilities(selection, { ...context, capabilities: [...capabilities].reverse() }, binding, NOW))
      .toEqual(result);
    expect(await prepareChefCapabilities(selection, binding, {
      adapterProtocol: 1, now: () => NOW, resolveContext: () => context,
    })).toEqual({ ready: false, reason: "selection_search_limit" });
  }, 10_000);

  it("retains the fast successful path for the same large catalog with an adequate budget", () => {
    const needs = Array.from({ length: 16 }, (_, index) => `need-${index}`);
    const capabilities: ChefCapabilityDescriptor[] = needs.flatMap((need, index) => ["a", "b"].map(suffix => ({
      id: `skill-${index}-${suffix}`, kind: "skill" as const, version: "1.0.0", provides: [need], requires: [],
      qualified: true, available: true, authorized: true, quality: 1, estimatedCostMicros: 1,
    })));
    const context: ChefCapabilityContext = {
      binding, observedAtMs: NOW - 100, validUntilMs: NOW + 1000,
      remainingBudgetMicros: 16, capabilities,
    };
    const result = resolveChefCapabilities(
      normalizeChefCapabilitySelection({ mode: "auto", needs, maxSelected: 16 }), context, binding, NOW,
    );
    expect(result).toMatchObject({ status: "ready", reason: "automatic_selection", estimatedCostMicros: 16 });
    expect(result.selected).toHaveLength(16);
    for (const need of needs) {
      expect(result.selected.some(item => capabilities.find(capability => capability.id === item.id)!.provides.includes(need))).toBe(true);
    }
  });
});
