/** Pure preview for Zernio comment automations. Never creates or activates a remote rule. */
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid draft');
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new Error('Invalid identifier');
  return value;
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new Error('Invalid text');
  return value.trim();
}
export function buildCommentAutomationDraft(targetValue: unknown, inputValue: unknown) {
  // The eventual caller must resolve the target from the authorized account registry.
  const target = object(targetValue);
  const input = object(inputValue);
  if (target.platform !== 'instagram' && target.platform !== 'facebook') throw new Error('Unsupported platform');
  if (typeof input.requireFollow !== 'boolean') throw new Error('Explicit follow choice required');
  if (input.requireFollow && target.platform !== 'instagram') throw new Error('Follow gate requires Instagram');
  if (!Array.isArray(input.keywords) || !input.keywords.length || input.keywords.length > 32) throw new Error('Explicit keywords required');
  const keywords: string[] = [];
  const seen = new Set<string>();
  for (const item of input.keywords) {
    const word = text(item, 64).normalize('NFKC');
    if (!/[\p{L}\p{N}]/u.test(word) || word.length > 64) throw new Error('Invalid keyword');
    const key = word.toLowerCase();
    if (!seen.has(key)) { seen.add(key); keywords.push(word); }
  }
  const rawUrl = text(input.giftUrl, 2048);
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('HTTPS gift link required');
  return {
    accountId: id(target.accountId), profileId: id(target.profileId),
    name: text(input.name, 128), trigger: 'comment' as const,
    platformPostId: id(input.platformPostId), postId: id(input.postId),
    keywords, matchMode: 'word' as const, typoTolerance: false,
    dmMessage: text(input.dmMessage, 640),
    buttons: [{ type: 'url' as const, title: 'Recevoir le cadeau', url: url.href }],
    linkTracking: false, alsoMatchInDms: false,
    ...(input.requireFollow ? {
      audience: { followerStatus: 'follower' as const, whenUnknown: 'verify' as const },
      followGate: { message: 'Abonne-toi si tu le souhaites, puis confirme pour recevoir le cadeau.', buttonLabel: 'Je confirme', notFollowingMessage: 'Abonnement non confirmé. Réessaie après avoir suivi le compte.' },
    } : {}),
  };
}
