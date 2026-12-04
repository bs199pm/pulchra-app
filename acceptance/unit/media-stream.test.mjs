import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopHost} from '../fixtures/central-unit-host.mjs';

test('desktop reads an authorized file piece and propagates denied access on the next piece', async t => {
  const fileId = 'blob_' + 'a'.repeat(52);
  const piece = {fileId, filename:'clip.mp4', mimeType:'video/mp4', index:0,
    totalPieces:2, plaintextBytes:3, contentBase64:'YWJj'};
  const routes = [];
  const host = await desktopHost(t, (req, res) => {
    routes.push(req.url);
    if (routes.length === 1) res.end(JSON.stringify(piece));
    else res.writeHead(403).end();
  });
  assert.deepEqual(await host.file.contentPiece(fileId, 0), piece);
  await assert.rejects(host.file.contentPiece(fileId, 1), {status:403});
  assert.deepEqual(routes, [0,1].map(i => '/v1/files/' + fileId + '/content/' + i));
});
