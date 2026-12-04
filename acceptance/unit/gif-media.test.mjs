import assert from 'node:assert/strict';
import test from 'node:test';
import {loadGif, providerUrl} from '../../src/core/runtime/gif-media.mjs';

test('GIF resolver rejects untrusted URLs and redirect targets before fetching them', async () => {
  for (const url of ['http://tenor.com/a.gif','https://tenor.com.evil.test/a.gif','https://user@tenor.com/a.gif','https://127.0.0.1/a.gif','https://tenor.com:444/a.gif']) {
    assert.throws(() => providerUrl(url));
  }
  let requests = 0;
  await assert.rejects(loadGif('https://tenor.com/test.gif', {fetcher:async () => {
    requests++; return new Response(null, {status:302, headers:{location:'https://127.0.0.1/private'}});
  }}));
  assert.equal(requests, 1);
});

test('share pages resolve GIF metadata and validate the returned bytes', async () => {
  const calls = [];
  const bytes = Buffer.from('GIF89a-test');
  const result = await loadGif('https://tenor.com/test.gif', {fetcher:async url => {
    calls.push(String(url));
    return calls.length === 1
      ? new Response('<meta content="https://media.tenor.com/test.gif?a=1&amp;b=2" property="og:image">', {headers:{'content-type':'text/html'}})
      : new Response(bytes);
  }});
  assert.deepEqual(Buffer.from(result), bytes);
  assert.equal(calls[1], 'https://media.tenor.com/test.gif?a=1&b=2');
  await assert.rejects(loadGif('https://media.giphy.com/test.gif', {fetcher:async () => new Response('<html>not a gif</html>')}));
});

test('Giphy share slugs resolve by item ID without depending on still-image metadata', async () => {
  let requested;
  await loadGif('https://giphy.com/gifs/reaction-surprised-WRQBXSCnEFJIuxktnw', {fetcher:async url => {
    requested = String(url); return new Response('GIF89a-test');
  }});
  assert.equal(requested, 'https://media.giphy.com/media/WRQBXSCnEFJIuxktnw/giphy.gif');
});
