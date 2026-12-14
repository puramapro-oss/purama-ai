import { describe, expect, it } from "vitest";
import { hashChefBrief, normalizeChefBrief, validateChefBrief, type ChefBrief } from "../src/chef/brief.js";

function base(): ChefBrief {
  return {
    briefId: "feature-x",
    version: 1,
    goal: "Construire X complètement",
    repo: "puramapro-oss/example",
    requirements: [
      { key: "R2", description: "Deuxième" },
      { key: "R1", description: "Première", critical: true },
    ],
    tasks: [
      {
        key: "T2",
        title: "Intégrer",
        instructions: "Intégrer et vérifier.",
        dependsOn: ["T1"],
        requirementKeys: ["R2"],
        provider: "claude",
        scopeKey: "src/x-integration",
        allowedPaths: ["src/x-integration"],
        verificationProfiles: ["default"],
      },
      {
        key: "T1",
        title: "Coder",
        instructions: "Coder et tester.",
        requirementKeys: ["R1"],
        provider: "codex",
        scopeKey: "src/x",
        allowedPaths: ["src/x"],
        verificationProfiles: ["default"],
      },
    ],
  };
}

describe("canonical CHEF briefs", () => {
  it("produit le même hash malgré un ordre superficiel différent", () => {
    const a = base();
    const b = base();
    b.requirements.reverse();
    b.tasks.reverse();
    expect(hashChefBrief(a)).toBe(hashChefBrief(b));
  });

  it("change le hash si une exigence change réellement", () => {
    const a = base();
    const b = base();
    b.requirements[0].description = "Exigence modifiée";
    expect(hashChefBrief(a)).not.toBe(hashChefBrief(b));
  });

  it("normalise les valeurs par défaut de façon déterministe", () => {
    const normalized = normalizeChefBrief(base());
    expect(normalized.requirements.map(r => r.key)).toEqual(["R1", "R2"]);
    expect(normalized.tasks.map(t => t.key)).toEqual(["T1", "T2"]);
    expect(normalized.tasks[0]).toMatchObject({ provider: "codex", accessMode: "write", priority: 0, maxAttempts: 3 });
  });

  it("refuse les requirements oubliées par le plan", () => {
    const value = base();
    value.tasks = value.tasks.filter(t => t.key === "T1");
    expect(() => validateChefBrief(value)).toThrow(/sans tâche/);
  });

  it("refuse une dépendance inconnue", () => {
    const value = base();
    value.tasks[1].dependsOn = ["MISSING"];
    expect(() => validateChefBrief(value)).toThrow(/Dépendance inconnue/);
  });

  it("refuse les cycles de dépendances", () => {
    const value = base();
    value.tasks.find(t => t.key === "T1")!.dependsOn = ["T2"];
    expect(() => validateChefBrief(value)).toThrow(/Cycle/);
  });

  it("refuse une tâche write sans périmètre de fichiers explicite", () => {
    const value = base();
    delete value.tasks[0].allowedPaths;
    expect(() => validateChefBrief(value)).toThrow(/allowedPaths/);
  });

  it("refuse les chemins qui sortent du dépôt et les doublons canoniques", () => {
    const escape = base();
    escape.tasks[0].allowedPaths = ["../secret"];
    expect(() => validateChefBrief(escape)).toThrow(/allowedPath/);

    const duplicate = base();
    duplicate.tasks[0].allowedPaths = ["src/x", " src/x "];
    expect(() => validateChefBrief(duplicate)).toThrow(/doublon/);
  });

  it("refuse les doublons de tâches et de requirements après normalisation", () => {
    const taskDup = base();
    taskDup.tasks.push({ ...taskDup.tasks[0] });
    expect(() => validateChefBrief(taskDup)).toThrow(/Task dupliquée/);

    const reqDup = base();
    reqDup.requirements.push({ ...reqDup.requirements[0] });
    expect(() => validateChefBrief(reqDup)).toThrow(/Requirement dupliquée/);

    const trimmedTaskDup = base();
    trimmedTaskDup.tasks.push({ ...trimmedTaskDup.tasks[0], key: " T2 " });
    expect(() => validateChefBrief(trimmedTaskDup)).toThrow(/Task dupliquée/);

    const trimmedReqDup = base();
    trimmedReqDup.requirements.push({ ...trimmedReqDup.requirements[0], key: " R2 " });
    expect(() => validateChefBrief(trimmedReqDup)).toThrow(/Requirement dupliquée/);
  });

  it.each([" ", "\t", "\n"])("refuse un cycle avec des espaces autour des dépendances (%j)", (ws) => {
    const value = base();
    value.tasks.find(t => t.key === "T1")!.dependsOn = [ws + "T2" + ws];
    value.tasks.find(t => t.key === "T2")!.dependsOn = [ws + "T1" + ws];
    expect(() => validateChefBrief(value)).toThrow(/Cycle/);
  });

  it.each([" ", "\t", "\n"])("normalise les références avant le hash et la transmission RPC (%j)", (ws) => {
    const value = base();
    value.tasks.find(t => t.key === "T2")!.dependsOn = [ws + "T1" + ws];
    value.tasks.find(t => t.key === "T1")!.requirementKeys = [ws + "R1" + ws];
    value.tasks.find(t => t.key === "T1")!.verificationProfiles = [ws + "default" + ws];
    expect(normalizeChefBrief(value)).toEqual(normalizeChefBrief(base()));
    expect(hashChefBrief(value)).toBe(hashChefBrief(base()));
  });
});
