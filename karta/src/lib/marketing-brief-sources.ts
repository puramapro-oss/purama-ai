/** Data-only contract shared with the existing brief form. The complete text
 * is the payload bound to KARTA's existing submission and retry identity. */
export const marketingBriefSources = ["posthog", "composio", "notion"] as const;
export type MarketingBriefSource = typeof marketingBriefSources[number];

export function readMarketingBrief(text: string): { sources: MarketingBriefSource[]; body: string } {
  // Submission already trims the brief. Preview the same effective header.
  const submitted = text.trimStart();
  const newline = submitted.indexOf("\n");
  const header = (newline === -1 ? submitted : submitted.slice(0, newline)).trim();
  const tags = new Set(header.split(/\s+/u));
  const sources = marketingBriefSources.filter(source => tags.has(`@${source}`));
  if (!sources.length || sources.length !== tags.size) return { sources: [], body: text };
  return { sources, body: newline === -1 ? "" : submitted.slice(newline + 1) };
}

export function toggleMarketingBriefSource(text: string, source: MarketingBriefSource): string {
  const { sources, body } = readMarketingBrief(text);
  const next = marketingBriefSources.filter(item => item === source ? !sources.includes(item) : sources.includes(item));
  if (!next.length) return body;
  return `${next.map(item => `@${item}`).join(" ")}\n${body}`;
}
