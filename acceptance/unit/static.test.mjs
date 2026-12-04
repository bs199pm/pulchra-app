import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {installUiProtocol} from '../../desktop/ui-protocol.mjs';

test('packaged bot worker gets its isolated content policy', async () => {
  let handle;
  installUiProtocol({protocol:{handle:(_scheme, callback) => { handle = callback; }},
    root:path.resolve('public'), hostOrigin:'http://127.0.0.1:4318'});
  const response = await handle(new Request('pulchra-ui://app/bot-embed-sandbox/worker.js'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-security-policy'),
    "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'; child-src 'none'");
});
