/** Shared version check for the existing workshop. Not an authorization or deployment grant. */
export interface WorkshopVerificationCandidate {
  readonly state: unknown;
  readonly finishedAt: unknown;
  readonly totalTasks: unknown;
  readonly verifiedTasks: unknown;
  readonly tasks: readonly {
    readonly key: unknown;
    readonly state: unknown;
    readonly outputSha: unknown;
    readonly evidenceCount: unknown;
  }[];
}

/** Call only with the server-loaded mission after checking current ownership and project access. */
export function getVerifiedWorkshopCommit(mission: WorkshopVerificationCandidate): string | undefined {
  const required = ["implementation", "functional-review", "security-review"];
  if (mission.state !== "verified_done" || typeof mission.finishedAt !== "string" ||
      !Number.isFinite(Date.parse(mission.finishedAt)) || mission.totalTasks !== required.length ||
      mission.verifiedTasks !== required.length || mission.tasks.length !== required.length) return undefined;
  const sha = mission.tasks.find(task => task.key === "implementation")?.outputSha;
  if (typeof sha !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(sha)) return undefined;
  const seen = new Set<string>();
  for (const task of mission.tasks) {
    if (typeof task.key !== "string" || !required.includes(task.key) || seen.has(task.key) ||
        task.state !== "verified_done" || task.outputSha !== sha || typeof task.evidenceCount !== "number" ||
        !Number.isSafeInteger(task.evidenceCount) || task.evidenceCount < 1) return undefined;
    seen.add(task.key);
  }
  return sha.toLowerCase();
}
