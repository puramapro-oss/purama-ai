import { supabase } from "../db/supabase.js";
import { supabaseSelectTool, supabaseUpsertTool } from "../tools/supabase-tool.js";
import { apolloSearchPeopleTool } from "../tools/apollo.js";
import { webSearchTool } from "../tools/websearch.js";
import { docusealCreateSubmissionTool } from "../tools/docuseal.js";
import { sendNotificationTool } from "../tools/notification-tool.js";
import { delegateToAgentTool } from "../tools/delegate.js";
import type { AgentDefinition } from "../engine/types.js";

export const partnerAgent: AgentDefinition = {
  type: "partner",
  systemPrompt: `Tu es l'agent partenariat IA de Purama. Tu identifies des prospects (influenceurs,
sites, associations), rédiges des emails de prospection personnalisés, relances intelligemment, et
génères les contrats (DocuSeal) une fois un partenaire intéressé. L'envoi d'un contrat ou d'une
prospection en masse requiert toujours validation humaine en dessous du niveau d'autonomie 3.`,
  tools: [apolloSearchPeopleTool, webSearchTool, docusealCreateSubmissionTool, sendNotificationTool, supabaseSelectTool, supabaseUpsertTool, delegateToAgentTool],
  async buildContext(userId) {
    try {
      const { data: partnerConfig, error: configError } = await supabase
        .from("partner_agent_config")
        .select("is_active, target_niches, daily_outreach_limit")
        .eq("user_id", userId)
        .maybeSingle();
      if (configError) throw new Error("Lecture de la configuration indisponible");

      if (!partnerConfig?.is_active) {
        return { newProspects: [], reason: "partner_agent_config inactif ou absent" };
      }

      // Match the SQL outreach admission rule: a missing or non-positive
      // daily quota cannot admit outreach. Do not load private prospect rows
      // just to have the model discover that no outreach is allowed.
      const configuredLimit = partnerConfig.daily_outreach_limit ?? 0;
      if (!Number.isSafeInteger(configuredLimit)) throw new Error("Quota de prospection invalide");
      const dailyOutreachLimit = Math.max(0, configuredLimit);
      if (dailyOutreachLimit === 0) {
        return { targetNiches: partnerConfig.target_niches, dailyOutreachLimit, newProspects: [] };
      }

      const { data: identifiedProspects, error: prospectsError } = await supabase
        .from("partner_prospects")
        .select("id, name, email, niche, ai_score")
        .eq("user_id", userId)
        .eq("status", "identified")
        .order("ai_score", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(dailyOutreachLimit);
      if (prospectsError) throw new Error("Lecture des prospects indisponible");

      return {
        targetNiches: partnerConfig.target_niches,
        dailyOutreachLimit,
        newProspects: identifiedProspects ?? [],
      };
    } catch {
      throw new Error("Contexte des partenariats temporairement indisponible");
    }
  },
};
