import assert from 'node:assert/strict';
import test from 'node:test';
import {publicAddress, previewMetadata, resolveLinkPreview} from '../../desktop/link-preview.mjs';

test('preview requests reject local, private and reserved destinations',async()=>{
  for (const address of ['127.0.0.1','10.0.0.1','169.254.169.254','192.168.1.1','::1','::ffff:127.0.0.1','fc00::1','0.0.0.0']) assert.equal(publicAddress(address),false,address);
  assert.equal(publicAddress('8.8.8.8'),true);
  for (const url of ['http://example.org','https://user:secret@example.org','https://127.0.0.1','https://example.org:8443']) {
    await assert.rejects(resolveLinkPreview(url,AbortSignal.timeout(1000)));
  }
});
test('metadata uses inert decoded text, bounded fields and relative HTTPS images',()=>{
  const preview=previewMetadata('<title>Fallback</title><meta property="og:title" content="A &amp; B"><meta name="description" content="Hello"><meta property="og:image" content="/image.png">','https://example.org/article');
  assert.deepEqual(preview,{url:'https://example.org/article',title:'A & B',description:'Hello',image:'https://example.org/image.png'});
  const bounded=previewMetadata(`<title>${'??'.repeat(500)}</title><meta property="og:image" content="javascript:alert(1)">`,'https://example.org');
  assert.ok(Buffer.byteLength(bounded.title)<=300);assert.equal(bounded.image,undefined);
});
