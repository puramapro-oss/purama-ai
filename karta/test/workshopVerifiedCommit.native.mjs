import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVerifiedWorkshopCommit } from '../src/chef/workshop-verified-commit.ts';

const sha = 'a'.repeat(40);
const mission = () => ({ state: 'verified_done', finishedAt: '2026-12-02T03:51:00Z', totalTasks: 3,
  verifiedTasks: 3, tasks: ['implementation', 'functional-review', 'security-review'].map(key => ({
    key, state: 'verified_done', outputSha: sha, evidenceCount: 1,
  })) });

test('admits the exact revision after all three checks', () => assert.equal(getVerifiedWorkshopCommit(mission()), sha));
test('admits SHA-256 Git commits', () => {
  const m = mission(); m.tasks.forEach(t => t.outputSha = 'B'.repeat(64));
  assert.equal(getVerifiedWorkshopCommit(m), 'b'.repeat(64));
});
test('is independent of task ordering and does not mutate input', () => {
  const m = mission(); m.tasks.reverse(); m.tasks.forEach(Object.freeze); Object.freeze(m.tasks); Object.freeze(m);
  assert.equal(getVerifiedWorkshopCommit(m), sha);
});
const rejected = {
  'active mission': m => { m.state = 'active'; },
  'cancelled mission': m => { m.state = 'cancelled'; },
  'missing completion': m => { m.finishedAt = null; },
  'invalid completion': m => { m.finishedAt = 'invalid'; },
  'incorrect total': m => { m.totalTasks = 4; },
  'incorrect verified count': m => { m.verifiedTasks = 2; },
  'missing task': m => { m.tasks.pop(); },
  'additional task': m => { m.tasks.push({...m.tasks[0]}); },
  'duplicate key': m => { m.tasks[2].key = m.tasks[1].key; },
  'unknown key': m => { m.tasks[2].key = 'external-review'; },
  'missing implementation': m => { m.tasks[0].key = 'external-review'; },
  'failed review': m => { m.tasks[1].state = 'failed'; },
  'different revision': m => { m.tasks[1].outputSha = 'b'.repeat(40); },
  'invalid revision': m => { m.tasks.forEach(t => t.outputSha = '../HEAD'); },
  'missing revision': m => { m.tasks[0].outputSha = null; },
  'missing evidence': m => { m.tasks[2].evidenceCount = 0; },
  'negative evidence': m => { m.tasks[2].evidenceCount = -1; },
  'fractional evidence': m => { m.tasks[2].evidenceCount = 1.5; },
  'infinite evidence': m => { m.tasks[2].evidenceCount = Infinity; },
  'NaN evidence': m => { m.tasks[2].evidenceCount = NaN; },
  'string evidence': m => { m.tasks[2].evidenceCount = '1'; },
};
for (const [name, change] of Object.entries(rejected)) test(`rejects ${name}`, () => {
  const m = mission(); change(m); assert.equal(getVerifiedWorkshopCommit(m), undefined);
});
