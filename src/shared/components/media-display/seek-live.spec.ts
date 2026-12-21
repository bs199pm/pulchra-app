import {TestBed} from '@angular/core/testing';
import {expect, it, vi} from 'vitest';
import {VideoControls} from './video-controls';

it('ignores short waits and clears the buffering indicator on pause', () => {
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  const fixture = TestBed.createComponent(VideoControls);
  try {
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', {value:false});
    fixture.componentRef.setInput('video', video);
    fixture.detectChanges();
    const indicator = () => {
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('.video-buffering');
    };
    video.dispatchEvent(new Event('waiting'));
    vi.advanceTimersByTime(299);
    expect(indicator()).toBeNull();
    video.dispatchEvent(new Event('playing'));
    vi.advanceTimersByTime(300);
    expect(indicator()).toBeNull();
    video.dispatchEvent(new Event('waiting'));
    vi.advanceTimersByTime(300);
    expect(indicator()).toBeTruthy();
    video.dispatchEvent(new Event('pause'));
    expect(indicator()).toBeNull();
  } finally {
    fixture.destroy();
    vi.useRealTimers();
  }
});

it('paints buffered ranges separately from the profile post playhead', () => {
  const video = document.createElement('video');
  Object.defineProperties(video, {
    duration: {value: 100},
    currentTime: {value: 25},
    buffered: {configurable: true, value: {
      length: 2, start: (i: number) => [0, 80][i], end: (i: number) => [60, 90][i],
    }},
  });
  const fixture = TestBed.createComponent(VideoControls);
  fixture.componentRef.setInput('video', video);
  fixture.componentRef.setInput('active', false);
  fixture.componentRef.setInput('postMode', true);
  fixture.detectChanges();
  const bar = fixture.nativeElement.querySelector('.video-seek');
  const track = () => getComputedStyle(bar).getPropertyValue('--video-track');
  expect(track()).toContain('25%');
  expect(track()).toContain('60%');
  expect(track()).toContain('80%');
  expect(track()).toContain('90%');
  Object.defineProperty(video, 'buffered', {value: {length: 0}});
  video.dispatchEvent(new Event('progress'));
  fixture.detectChanges();
  expect(track()).toContain('25%');
  expect(track()).not.toContain('60%');
  fixture.destroy();
});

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
