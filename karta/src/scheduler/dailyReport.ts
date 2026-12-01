import { supabase } from "../db/supabase.js";
import { notify } from "../engine/notify.js";
import type { AgentType } from "../engine/types.js";
import { routineRuntimeConfig } from "../routines/runtime.js";
import { routineStore } from "../routines/store.js";

interface RunRow {
  id: string;
  user_id: string;
  agent_type: AgentType;
  status: string;
  mode: string;
  claude_mock: boolean;
}

interface DailyTotals {
  firstAgent: AgentType;
  byAgent: Map<string, number>;
  total: number;
  success: number;
  errors: number;
  awaiting: number;
  simulated: number;
  skipped: number;
}

/** Rapport quotidien 8h (cf brief Phase 1) : résumé des 24 dernières heures, par utilisateur. */
export async function runDailyReport(isActive: () => boolean = () => true): Promise<void> {
  if (!isActive()) return;
  const until = new Date();
  const since = new Date(until.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const byUser = new Map<string, DailyTotals>();
  let after: string | undefined;
  while (isActive()) {
    let page = supabase.from("karta_runs")
      .select("id, user_id, agent_type, status, mode, claude_mock")
      .gte("started_at", since).lt("started_at", until.toISOString())
      .order("id", { ascending: true }).limit(500);
    if (after) page = page.gt("id", after);
    const { data, error } = await page;
    if (error || !Array.isArray(data)) throw new Error("Rapport quotidien : données indisponibles");
    // PostgREST may cap a response below 500 rows. Only an empty page is final.
    if (data.length === 0) break;
    const rows = data as RunRow[];
    const next = rows[rows.length - 1].id;
    if (!next || (after && next <= after)) throw new Error("Rapport quotidien : pagination interrompue");
    for (const run of rows) countRun(byUser, run);
    after = next;
  }
  const notificationFailures: unknown[] = [];

  for (const [userId, totals] of byUser) {
    if (!isActive()) return;
    const { total, success, errors, awaiting, simulated, skipped, byAgent } = totals;
    const other = total - success - errors - awaiting - simulated - skipped;
    const agentBreakdown = [...byAgent.entries()].map(([type, count]) => `${type}: ${count}`).join(", ");

    try {
      const preferences = await routineStore.preferences(userId);
      if (!isActive()) return;
      if (preferences?.daily_report_enabled === false) continue;
      // A personalized recurring briefing replaces the legacy generic digest.
      // Its pause never silently turns the old morning message back on.
      if (routineRuntimeConfig().enabled) {
        const routines = await routineStore.list(userId);
        if (!isActive()) return;
        if (routines.some(routine => ["daily", "weekly"].includes(routine.config.schedule.kind))) continue;
      }
      await notify({
        userId,
        agentType: totals.firstAgent,
        title: "Rapport quotidien de tes agents IA",
        body: `${total} cycle(s) enregistré(s) (${agentBreakdown}). ${success} réussi(s) hors simulation, ${errors} en erreur, ${awaiting} en attente de validation ou de vérification, ${simulated} simulé(s), ${skipped} ignoré(s)${other > 0 ? `, ${other} en cours ou de statut à vérifier` : ""}.`,
        actionType: "daily_report",
        priority: "low",
        channels: preferences?.email_enabled === false ? ["in_app"] : ["in_app", "email"],
      });
    } catch (notificationError) {
      // Une notification déjà partiellement appliquée n'est pas répétée ici.
      // Les autres destinataires doivent néanmoins recevoir leur propre rapport.
      notificationFailures.push(notificationError);
    }
  }
  if (notificationFailures.length > 0) {
    throw new AggregateError(notificationFailures, `${notificationFailures.length}/${byUser.size} rapport(s) non confirmés — vérifier sans renvoi automatique`);
  }
}

function countRun(byUser: Map<string, DailyTotals>, run: RunRow): void {
  let totals = byUser.get(run.user_id);
  if (!totals) {
    totals = { firstAgent: run.agent_type, byAgent: new Map(), total: 0,
      success: 0, errors: 0, awaiting: 0, simulated: 0, skipped: 0 };
    byUser.set(run.user_id, totals);
  }
  totals.total++;
  totals.byAgent.set(run.agent_type, (totals.byAgent.get(run.agent_type) ?? 0) + 1);
  switch (run.status) {
    case "success":
      if (run.mode === "simulation" || run.claude_mock) totals.simulated++;
      else totals.success++;
      break;
    case "simulated": totals.simulated++; break;
    case "error": totals.errors++; break;
    case "awaiting_approval": totals.awaiting++; break;
    case "skipped": totals.skipped++; break;
  }
}
