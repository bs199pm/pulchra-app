import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {onCleanup} from '../test-workspace.mjs';
import {runtime} from '../../src/core/runtime/client.mjs';

// Supply the desktop preload and a disposable loopback responder. Requests
// pass through the real frontend adapter and the installed browser SDK.
export async function desktopHost(t, respond) {
  const token = 'ab'.repeat(32);
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    respond(req, res);
  });
  const desktop = new EventTarget();
  onCleanup(t, async attempt => {
    await attempt(() => desktop.dispatchEvent(new Event('pagehide')));
    delete globalThis.window;
    await attempt(() => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  assert.equal(globalThis.window, undefined);
  desktop.pulchraDesktop = {hostOrigin:'http://127.0.0.1:' + server.address().port, hostToken:token};
  globalThis.window = desktop;
  return runtime().host;
}
