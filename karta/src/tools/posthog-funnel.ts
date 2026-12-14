import type { ToolDefinition } from "../engine/types.js";
import { validateToolParams } from "../engine/tool-input.js";
import { createProviderDeadline, requestProviderJson } from "./provider-http.js";

const UNAVAILABLE = "Entonnoir PostHog en cache indisponible ou incompatible.";
const FORBIDDEN = "Lecture de l’entonnoir PostHog non autorisée.";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ID = /^[1-9][0-9]{0,14}$/;
const STEP_LIMIT = 8;
const WEEK = 7;
// Only product vocabulary we control reaches the model. Analytics event and
// display names are arbitrary strings, even if the insight itself is trusted.
const LABELS = new Map<string, string>([
  ["$pageview", "Page consultée"], ["view_item", "Fiche produit consultée"],
  ["product_viewed", "Fiche produit consultée"], ["add_to_cart", "Ajout au panier"],
  ["begin_checkout", "Début de commande"], ["checkout_started", "Début de commande"],
  ["purchase", "Achat"], ["purchase_completed", "Achat finalisé"],
  ["sign_up", "Inscription"], ["signed_up", "Inscription"], ["signup_completed", "Inscription terminée"],
  ["project_created", "Projet créé"], ["onboarding_completed", "Prise en main terminée"],
]);

interface FunnelSummary {
  status: "read" | "simulated";
  cachedAt: string | null;
  windowDays: 7;
  steps: Array<{ position: number; label: string; count: number }>;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(UNAVAILABLE);
  return value as Record<string, unknown>;
}

function cacheTimestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 40 ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) {
    throw new Error(UNAVAILABLE);
  }
  const instant = Date.parse(value);
  const day = value.slice(0, 10);
  if (!Number.isFinite(instant) || instant > Date.now() ||
      new Date(day + "T00:00:00Z").toISOString().slice(0, 10) !== day) throw new Error(UNAVAILABLE);
  return new Date(instant).toISOString();
}

function summary(receipt: unknown, insightId: string): FunnelSummary {
  const insight = record(receipt);
  if (insight.id !== Number(insightId) || insight.deleted !== false || insight.is_cached !== true ||
      (insight.hasMore != null && insight.hasMore !== false)) throw new Error(UNAVAILABLE);
  if (insight.query_status != null) {
    const status = record(insight.query_status);
    if (status.complete !== true || status.error || status.error_message) throw new Error(UNAVAILABLE);
  }
  const cachedAt = cacheTimestamp(insight.last_refresh);
  const node = record(insight.query);
  const query = node.kind === "InsightVizNode" ? record(node.source) : node;
  const dates = record(query.dateRange);
  const filters = record(query.funnelsFilter ?? {});
  const breakdown = record(query.breakdownFilter ?? {});
  const conversionDays = filters.funnelWindowInterval ?? 14; // PostHog default
  if (query.kind !== "FunnelsQuery" || dates.date_from !== "-7d" || dates.date_to != null ||
      query.aggregation_group_type_index != null || (query.samplingFactor ?? 1) !== 1 || breakdown.breakdown != null ||
      (breakdown.breakdowns != null && (!Array.isArray(breakdown.breakdowns) || breakdown.breakdowns.length !== 0)) ||
      (filters.funnelVizType ?? "steps") !== "steps" || (filters.funnelOrderType ?? "ordered") !== "ordered" ||
      (filters.funnelWindowIntervalUnit ?? "day") !== "day" || typeof conversionDays !== "number" ||
      !Number.isInteger(conversionDays) || conversionDays < 1 || conversionDays > 14) throw new Error(UNAVAILABLE);

  const { series } = query;
  const rows = insight.result;
  if (!Array.isArray(series) || series.length < 2 || series.length > STEP_LIMIT ||
      !Array.isArray(rows) || rows.length !== series.length) throw new Error(UNAVAILABLE);
  let previousCount = Infinity;
  const steps = series.map((entry, index) => {
    const step = record(entry);
    const row = record(rows[index]);
    const event = step.event;
    const count = row.count;
    if (step.kind !== "EventsNode" || typeof event !== "string" || event.length < 1 || event.length > 256 ||
        step.optionalInFunnel === true || row.order !== index || row.type !== "events" ||
        row.action_id !== event || row.breakdown_value != null || row.breakdown != null ||
        !Array.isArray(row.people) || row.people.length !== 0 ||
        typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 || count > previousCount) {
      throw new Error(UNAVAILABLE);
    }
    previousCount = count;
    const position = index + 1;
    return { position, label: LABELS.get(event) ?? `Étape ${position}`, count };
  });
  return { status: "read", cachedAt, windowDays: WEEK, steps };
}

// PostHog Insights GET accepts refresh=force_cache (never calculate).
// https://posthog.com/docs/api/insights and https://posthog.com/docs/api/queries
export const posthogFunnelTool: ToolDefinition<Record<string, never>, FunnelSummary> = {
  name: "posthog_funnel",
  description: "Lit les effectifs agrégés d’un entonnoir ordonné déjà calculé sur sept jours, à la date du cache.",
  sensitive: false,
  tracePolicy: "metadata_only",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  async execute(params, ctx) {
    if (!ctx || ctx.agentType !== "maitre-des-publicites" || !["simulation", "live"].includes(ctx.mode) ||
        typeof ctx.userId !== "string" || ctx.userId.length !== 36 || !UUID.test(ctx.userId) ||
        ctx.userId !== process.env.KARTA_POSTHOG_OWNER_ID) throw new Error(FORBIDDEN);
    try { validateToolParams(posthogFunnelTool, params); } catch { throw new Error("Paramètres PostHog invalides."); }
    if (ctx.mode === "simulation") return { status: "simulated", cachedAt: null, windowDays: WEEK, steps: [] };

    const region = process.env.KARTA_POSTHOG_REGION;
    const projectId = process.env.KARTA_POSTHOG_PROJECT_ID ?? "";
    const insightId = process.env.KARTA_POSTHOG_INSIGHT_ID ?? "";
    const key = process.env.KARTA_POSTHOG_API_KEY ?? "";
    if ((region !== "eu" && region !== "us") || !ID.test(projectId) || !ID.test(insightId) ||
        !/^phx_[A-Za-z0-9_-]{1,256}$/.test(key)) throw new Error(UNAVAILABLE);
    const url = `https://${region}.posthog.com/api/projects/${projectId}/insights/${insightId}/?refresh=force_cache`;
    const deadline = createProviderDeadline(5000, UNAVAILABLE);
    try {
      const receipt = await requestProviderJson(url, {
        method: "GET", headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      }, deadline, 128 * 1024);
      const result = summary(receipt, insightId);
      deadline.check();
      return result;
    } catch { throw new Error(UNAVAILABLE); }
    finally { deadline.close(); }
  },
};
