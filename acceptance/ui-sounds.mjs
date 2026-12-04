import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {onCleanup} from './test-workspace.mjs';
import {callRosterSounds} from '../src/core/runtime/ui-sounds.mjs';

test('voice cues ignore initial members, local identity, devices and repeated rosters', () => {
  const cues=[];
  const update=callRosterSounds('self', cue=>cues.push(cue));
  const roster=(...ids)=>ids.map(identityId=>({identityId}));
  update(roster('self','alice'));
  update(roster('self','alice','alice'));
  assert.deepEqual(cues,[]);
  update(roster('self','alice','bob'));
  update(roster('self','alice','bob'));
  assert.deepEqual(cues,['vc-join']);
  update(roster('self','bob'));
  assert.deepEqual(cues,['vc-join','vc-leave']);
  const next=callRosterSounds('self',cue=>cues.push(cue));
  next(roster('self','carol'));
  assert.equal(cues.length,2,'A new call must reset the initial roster');
});

test('the supplied three WAV files play through the production cue player in Edge', async t=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  onCleanup(t,attempt=>attempt(()=>browser.close()));
  const page=await browser.newPage();
  const requested=[];
  await page.route('http://sounds.test/**',async route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname.startsWith('/sounds/')) {
      requested.push(pathname);
      await route.fulfill({contentType:'audio/wav',body:await readFile('public'+pathname)});
    } else if(pathname==='/ui-sounds.mjs') {
      await route.fulfill({contentType:'text/javascript',body:await readFile('src/core/runtime/ui-sounds.mjs')});
    } else await route.fulfill({contentType:'text/html',body:`<button>Play</button><script type="module">
      import {playUiSound} from './ui-sounds.mjs';
      window.playUiSound=playUiSound;
      window.played=[];
      const NativeAudio=window.Audio;
      window.Audio=function(url){const audio=new NativeAudio(url);
        audio.addEventListener('ended',()=>window.played.push({url,duration:audio.duration,error:audio.error}));return audio;};
      document.querySelector('button').onclick=()=>playUiSound(window.cue);
    </script>`});
  });
  await page.goto('http://sounds.test/');
  for(const cue of ['notification','vc-join','vc-leave']) {
    await page.evaluate(cue=>window.cue=cue,cue);
    await page.getByRole('button').click();
    await page.waitForFunction(cue=>window.played.some(p=>p.url.endsWith('/'+cue+'.wav')),cue);
  }
  assert.deepEqual(requested.sort(),['/sounds/notification.wav','/sounds/vc-join.wav','/sounds/vc-leave.wav']);
  for(const played of await page.evaluate(()=>window.played)) {
    assert.equal(played.error,null);assert.ok(played.duration>0);
  }
});
