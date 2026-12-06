import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCommentAutomationDraft } from './social-comment-automation.ts';
const target = { platform: 'instagram', accountId: 'acc_1', profileId: 'prof_1' };
const input = { name: 'Guide', platformPostId: 'media_1', postId: 'post_1', keywords: ['CADEAU', ' cadeau ', 'Guide'], dmMessage: 'Voici le guide.', giftUrl: 'https://purama.dev/guide', requireFollow: true };
test('builds a scoped Instagram draft with explicit follow verification and no tracking', () => {
  const result = buildCommentAutomationDraft(target, input);
  assert.deepEqual(result.keywords, ['CADEAU', 'Guide']);
  assert.equal(result.accountId, 'acc_1');
  assert.equal(result.profileId, 'prof_1');
  assert.equal(result.platformPostId, 'media_1');
  assert.equal(result.matchMode, 'word');
  assert.equal(result.linkTracking, false);
  assert.deepEqual(result.audience, { followerStatus: 'follower', whenUnknown: 'verify' });
  assert.deepEqual(result.buttons, [{type: 'url', title: 'Recevoir le cadeau', url: 'https://purama.dev/guide'}]);
});
test('rejects wildcard, unscoped and unsupported campaigns', () => {
  assert.throws(() => buildCommentAutomationDraft(target, {...input, keywords: []}));
  assert.throws(() => buildCommentAutomationDraft(target, {...input, platformPostId: ''}));
  assert.throws(() => buildCommentAutomationDraft(target, {...input, postId: ''}));
  assert.throws(() => buildCommentAutomationDraft({...target, platform: 'tiktok'}, input));
  assert.throws(() => buildCommentAutomationDraft({...target, platform: 'facebook'}, input));
});
test('rejects invalid messages, targets and unsafe URL schemes', () => {
  for (const giftUrl of ['http://purama.dev/guide', 'javascript:alert(1)', 'https://user:password@purama.dev/']) {
    assert.throws(() => buildCommentAutomationDraft(target, {...input, giftUrl}));
  }
  assert.throws(() => buildCommentAutomationDraft(target, {...input, dmMessage: 'a'.repeat(641)}));
  assert.throws(() => buildCommentAutomationDraft({...target, accountId: ''}, input));
  assert.throws(() => buildCommentAutomationDraft(target, {...input, requireFollow: 'yes'}));
});
test('Facebook can deliver requested gift without Instagram-only gate', () => {
  const result = buildCommentAutomationDraft({...target, platform: 'facebook'}, {...input, requireFollow: false});
  assert.equal(result.audience, undefined);
  assert.equal(result.followGate, undefined);
  assert.equal(result.alsoMatchInDms, false);
});
