import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLmStudioTransport } from '../src/claude/lmstudio.ts';
for (const runtime of ['ollama','Colibri','',null,0,false,{},[],'api','offline']) {
  test(`refuses invalid runtime ${JSON.stringify(runtime)}`, () => {
    assert.throws(() => createLmStudioTransport({model:'fixture',runtime}), /Moteur local/);
  });
}
for (const [runtime, origin] of [[undefined,'http://127.0.0.1:1234'],['lmstudio','http://127.0.0.1:1234'],['colibri','http://127.0.0.1:8000']]) {
  test(`preserves known runtime ${runtime}`, () => {
    assert.equal(createLmStudioTransport({model:'fixture',runtime}).clientOptions.baseURL,origin);
  });
}
