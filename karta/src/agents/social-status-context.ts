import type { AgentContextInput, AgentTrigger } from "../engine/types.js";
import { createSocialStatusTool, type SocialStatusResult } from "../tools/social-status.js";
import { posthogFunnelTool } from "../tools/posthog-funnel.js";
import { composioListConnectionsTool, composioNotionBriefTool, readComposioMarketingSources } from "../tools/composio-connections.js";
import { readMarketingBrief } from "../lib/marketing-brief-sources.js";

const reader = createSocialStatusTool();
const LIMITS = { accounts: 14, posts: 10 } as const;
type Resource = keyof typeof LIMITS;
type Page = SocialStatusResult | { status: "unavailable"; resource: Resource };

function page(result: PromiseSettledResult<SocialStatusResult>, resource: Resource): Page {
  return result.status === "fulfilled" && result.value.status === "read"
    ? result.value : { status: "unavailable", resource };
}

// Only the first line of a claimed, manually submitted brief selects sources.
// Quoted mentions later in the text, trigger payload text and scheduled runs
// cannot opt a user into sharing their provider data with the selected model.
async function requestedSources(brief: string, trigger: AgentTrigger, userId: string) {
  if (trigger.type !== "manual" || trigger.source !== "brief-api") return {};
  const { sources, body } = readMarketingBrief(brief);
  if (!body.trim() || !sources.length) return {};
  const context = { userId, agentType: "maitre-des-publicites", mode: "live" } as const;
  const unavailable = () => ({ status: "unavailable" as const });
  const reads: Promise<Record<string, unknown>>[] = [];
  if (sources.includes("posthog")) {
    reads.push(posthogFunnelTool.execute({}, context).then(posthog => ({ posthog })).catch(() => ({ posthog: unavailable() })));
  }
  if (sources.includes("composio") && sources.includes("notion")) {
    reads.push(readComposioMarketingSources(context)
      .then(({ inventory, brief: notion }) => ({ composio: inventory, notion }))
      .catch(() => ({ composio: unavailable(), notion: unavailable() })));
  } else if (sources.includes("composio")) {
    reads.push(composioListConnectionsTool.execute({}, context).then(composio => ({ composio })).catch(() => ({ composio: unavailable() })));
  } else if (sources.includes("notion")) {
    reads.push(composioNotionBriefTool.execute({}, context).then(notion => ({ notion })).catch(() => ({ notion: unavailable() })));
  }
  return { requestedSources: Object.assign({}, ...await Promise.all(reads)) };
}

/**
 * The single-decision engine needs these reads before inference. Only KARTA's
 * prepared live brief enables them; trigger fields grant no read authority.
 * The existing reader owns projections, tenant checks, schema and deadlines.
 */
export async function buildSocialBriefContext(
  userId: string, trigger: AgentTrigger, prepared?: AgentContextInput,
): Promise<Record<string, unknown>> {
  const brief = prepared?.pendingBrief;
  const base = brief ? { items: [{ brief }] } : { items: [], reason: "aucun brief en attente" };
  if (!brief || prepared?.executionMode !== "live") return base;

  const context = { userId, agentType: "maitre-des-publicites" as const, mode: "live" as const };
  const [results, sources] = await Promise.all([
    Promise.allSettled([
      reader.execute({ resource: "accounts", limit: LIMITS.accounts }, context),
      reader.execute({ resource: "posts", limit: LIMITS.posts }, context),
    ]),
    requestedSources(brief, trigger, userId),
  ]);
  const accounts = page(results[0], "accounts");
  const posts = page(results[1], "posts");
  const available = Number(accounts.status === "read") + Number(posts.status === "read");
  return {
    ...base,
    ...sources,
    socialStatus: {
      source: "stored_social_metadata",
      availability: available === 2 ? "available" : available === 1 ? "partial" : "unavailable",
      coverage: "bounded_first_pages_by_id",
      atomicSnapshot: false,
      limits: { ...LIMITS },
      providerHealth: "not_checked",
      liveProviderCheckPerformed: false,
      publicationPerformed: false,
      accounts, posts,
    },
  };
}
