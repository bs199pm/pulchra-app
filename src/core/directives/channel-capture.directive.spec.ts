import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {HlmSheetImports} from '@spartan-ng/helm/sheet';
import {DESKTOP_WINDOW} from '../services/desktop-window.service';
import {ChannelCapture, syncChannelBackdrop} from './channel-capture.directive';
import {mirrorChannelPanel} from './channel-panel-mirror';

it('mirrors message hover across toolbar descendants without marking the input document', () => {
  const source = document.createElement('section');
  source.innerHTML = '<div class="message-container"><message-actions><button>Reply</button></message-actions></div>';
  const row = source.firstElementChild!;
  const mirror = mirrorChannelPanel(source, document.implementation.createHTMLDocument());
  const copy = mirror.panel.firstElementChild!;
  try {
    row.dispatchEvent(new Event('pointerenter'));
    row.querySelector('button')!.dispatchEvent(new Event('pointerleave'));
    expect(copy.hasAttribute('data-mirror-hover')).toBe(true);
    expect(row.hasAttribute('data-mirror-hover')).toBe(false);
    row.dispatchEvent(new Event('pointerleave'));
    expect(copy.hasAttribute('data-mirror-hover')).toBe(false);
  } finally {
    mirror.destroy();
  }
});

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
  backdrop.style.backdropFilter = 'blur(4px)';
  try {
    expect(syncChannelBackdrop(background)).toBe(true);
    expect(background.style.filter).toBe('blur(4px)');
    expect(Number(background.style.opacity)).toBeCloseTo(0.3);
    const path = background.style.clipPath.replaceAll(' ', '');
    expect(path).toContain('M2010H120V90H20Z');
    expect(path.match(/M00/g)).toHaveLength(1);
  } finally {
    container.remove();
  }
  expect(syncChannelBackdrop(background)).toBe(false);
  expect(background.style.filter).toBe('none');
  expect(background.style.opacity).toBe('1');
  expect(background.style.clipPath).toBe('none');
});

@Component({
  imports:[HlmSheetImports],
  template:`<hlm-sheet [side]="side">
    <button hlmSheetTrigger>Open</button>
    <hlm-sheet-content *hlmSheetPortal><h2 hlmSheetTitle>Navigation</h2></hlm-sheet-content>
  </hlm-sheet>`,
})
class NavigationHost {
  side: 'left' | 'right' = 'left';
}

it.runIf(typeof Element.prototype.getAnimations === 'function').each(['left', 'right'] as const)(
  'keeps protected content visible outside the %s navigation sheet', async side => {
    const fixture = TestBed.createComponent(NavigationHost);
    fixture.componentInstance.side = side;
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click();
    await fixture.whenStable();
    const sheet = document.querySelector('[data-slot="sheet-content"]')!;
    const backdrop = document.querySelector('.cdk-overlay-backdrop')!;
    await Promise.all([...sheet.getAnimations(), ...backdrop.getAnimations()].map(a => a.finished));
    const background = document.createElement('div');
    expect(syncChannelBackdrop(background)).toBe(true);
    expect(Number(background.style.opacity)).toBeCloseTo(0.9);
    const {left,right,top,bottom} = sheet.getBoundingClientRect();
    expect(background.style.clipPath.replaceAll(' ', '')).toContain(`M${left}${top}H${right}V${bottom}H${left}Z`);
    fixture.destroy();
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

it('keeps older messages and day dividers in order across separate insertions in one render', async () => {
  const source = document.createElement('section');
  source.innerHTML = '<!--anchor--><user-message>Dec 15 09:14</user-message>';
  const anchor = source.firstChild!;
  const mirror = mirrorChannelPanel(source, document.implementation.createHTMLDocument());
  const latest = mirror.panel.lastChild;
  try {
    for (const label of ['Dec 14 18:08', 'Dec 14 18:38', 'Dec 15', 'Dec 15 09:12']) {
      const row = document.createElement(label === 'Dec 15' ? 'channel-event' : 'user-message');
      row.textContent = label;
      source.insertBefore(row, anchor);
    }
    await Promise.resolve();
    expect(mirror.panel.innerHTML).toBe(source.innerHTML);
    expect(mirror.panel.lastChild).toBe(latest);
    source.firstChild!.remove();
    source.insertBefore(source.lastChild!, anchor);
    await Promise.resolve();
    expect(mirror.panel.innerHTML).toBe(source.innerHTML);
    expect(mirror.panel.lastElementChild).toBe(latest);
  } finally {
    mirror.destroy();
  }
});

it('keeps the same panel while messages scroll and the draft changes', async ({onTestFinished}) => {
  const source = document.createElement('section');
  source.innerHTML = '<div style="height:32px;overflow:auto;overflow-anchor:none"><span style="display:block;height:160px">First</span></div><div contenteditable="true"></div>';
  const frame = document.createElement('iframe');
  document.body.append(source, frame);
  onTestFinished(() => {source.remove(); frame.remove();});
  const doc = frame.contentDocument!;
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
