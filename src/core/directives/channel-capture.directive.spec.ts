import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {DESKTOP_WINDOW} from '../services/desktop-window.service';
import {ChannelCapture} from './channel-capture.directive';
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
