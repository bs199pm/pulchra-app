import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {DESKTOP_WINDOW} from '../services/desktop-window.service';
import {ChannelCapture, syncChannelBackdrop} from './channel-capture.directive';
import {mirrorChannelPanel} from './channel-panel-mirror';

@Component({
  imports:[ChannelCapture],
  template:`<header>Public</header>
    <section [channelCapture]="enabled()" captureScope="panel">
      <article [channelCapture]="false">Message</article>
    </section>`,
})
class Host {
  readonly enabled = signal(true);
}

it.each(['overlay', 'cdk-overlay'])('mirrors the %s backdrop and clears it on close', prefix => {
  const background = document.createElement('div');
  const backdrop = document.createElement('div');
  backdrop.className = prefix + '-backdrop';
  backdrop.style.backgroundColor = 'rgba(0, 0, 0, 0.7)';
  const panel = document.createElement('div');
  panel.className = prefix === 'overlay' ? 'overlay-panel' : 'cdk-overlay-pane';
  panel.getBoundingClientRect = () => new DOMRect(20, 10, 100, 80);
  const container = document.createElement('div');
  container.className = 'cdk-overlay-pane pm-profile-popover-layer';
  container.getBoundingClientRect = () => new DOMRect(0, 0, innerWidth, innerHeight);
  container.append(backdrop, panel);
  document.body.append(container);
  // jsdom omits backdrop-filter from computed styles.
  const style = getComputedStyle(backdrop);
  Object.defineProperty(style, 'backdropFilter', {value:'blur(4px)'});
  const computed = vi.spyOn(window, 'getComputedStyle').mockReturnValueOnce(style);
  try {
    expect(syncChannelBackdrop(background)).toBe(true);
    expect(background.style.filter).toBe('blur(4px)');
    expect(Number(background.style.opacity)).toBeCloseTo(0.3);
    expect(background.style.clipPath).toContain('M20 10H120V90H20Z');
    expect(background.style.clipPath.match(/M0 0/g)).toHaveLength(1);
  } finally {
    computed.mockRestore();
    container.remove();
  }
  expect(syncChannelBackdrop(background)).toBe(false);
  expect(background.style.filter).toBe('none');
  expect(background.style.opacity).toBe('1');
  expect(background.style.clipPath).toBe('none');
});

it('never excludes the desktop when the channel layer is unavailable', async () => {
  const setCaptureProtection = vi.fn();
  TestBed.configureTestingModule({providers:[{provide:DESKTOP_WINDOW,useValue:{setCaptureProtection}}]});
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('section').style.opacity).toBe('');
  fixture.componentInstance.enabled.set(false);
  await fixture.whenStable();
  fixture.destroy();
  expect(setCaptureProtection).not.toHaveBeenCalled();
});

it('keeps the same panel while messages scroll and the draft changes', async () => {
  const source = document.createElement('section');
  source.innerHTML = '<div><span>First</span></div><div contenteditable="true"></div>';
  const doc = document.implementation.createHTMLDocument();
  const mirror = mirrorChannelPanel(source, doc);
  doc.body.append(mirror.panel);
  const first = mirror.panel.querySelector('span');
  source.firstElementChild!.scrollTop = 48;
  source.firstElementChild!.dispatchEvent(new Event('scroll'));
  source.lastElementChild!.textContent = 'Draft';
  source.firstElementChild!.prepend('Older');
  await Promise.resolve();
  mirror.update();
  expect(mirror.panel.querySelector('span')).toBe(first);
  expect(mirror.panel.textContent).toBe('OlderFirstDraft');
  expect(mirror.panel.firstElementChild!.scrollTop).toBe(48);
  mirror.destroy();
  expect(doc.body.childElementCount).toBe(0);
});
