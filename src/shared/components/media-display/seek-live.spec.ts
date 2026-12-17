import {TestBed} from '@angular/core/testing';
import {expect, it} from 'vitest';
import {VideoControls} from './video-controls';

it.runIf(!!document.createElement('video').canPlayType('video/mp4; codecs="avc1.64000a"'))('tracks a one-second looping post video between timeupdate events', async () => {
  const video = document.createElement('video');
  video.loop = true;
  video.muted = true;
  const {commands} = await import('vitest/browser');
  const clip = await commands.readFile('acceptance/fixtures/central-attachment.mp4', 'base64');
  video.src = 'data:video/mp4;base64,' + clip;
  const fixture = TestBed.createComponent(VideoControls);
  fixture.componentRef.setInput('video', video);
  fixture.componentRef.setInput('postMode', true);
  fixture.detectChanges();
  await video.play();
  await fixture.whenStable();
  const bar: HTMLInputElement = fixture.nativeElement.querySelector('.video-seek');
  const progress = () => parseFloat(getComputedStyle(bar).getPropertyValue('--progress'));
  const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  let updates = 0;
  video.addEventListener('timeupdate', () => updates++);
  const positions = new Set<number>();
  let last = video.currentTime, replay = false;
  const end = performance.now() + 1350;
  while (performance.now() < end) {
    await frame();
    positions.add(progress());
    if (video.currentTime < last && progress() < 20) replay = true;
    last = video.currentTime;
  }
  console.log('Distinct bar positions', positions.size, 'media updates', updates);
  expect(positions.size).toBeGreaterThan(updates * 2);
  expect(replay).toBe(true);
  video.pause();
  await frame();
  const paused = progress();
  await frame();
  expect(progress()).toBe(paused);
  bar.value = '0.75';
  bar.dispatchEvent(new Event('input'));
  await frame();
  expect(progress()).toBeCloseTo(75, 0);
  fixture.componentRef.setInput('active', false);
  fixture.detectChanges();
  expect(video.paused).toBe(true);
  fixture.destroy();
});
