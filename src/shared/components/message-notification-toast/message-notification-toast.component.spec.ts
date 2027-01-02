import {TestBed} from '@angular/core/testing';
import axe from 'axe-core';
import {MessageNotificationToast} from './message-notification-toast.component';

describe('shared message notification card', () => {
  it('keeps the sender font and complete initials when artwork is missing', async () => {
    const fixture=TestBed.createComponent(MessageNotificationToast);
    fixture.componentRef.setInput('data',{displayName:'\uf8ff_APPLES_\uf8ff',channelName:'General',communityName:'\u{1f469}\u200d\u{1f4bb} Team',
      direct:false,anonymous:false,preview:'Hello',sender:{displayNameStyle:{font:'unifrakturcook',effect:'solid',colorStop1:'#ff00ff',letterSpacing:0}}});
    fixture.componentRef.setInput('onActivate',()=>{});
    await fixture.whenStable();
    const root:HTMLElement=fixture.nativeElement;
    expect(root.querySelector('.community-artwork')?.textContent).toBe('\u{1f469}\u200d\u{1f4bb}');
    expect(root.querySelector('.notification-avatar')?.getAttribute('style')).toContain('Pulchra UnifrakturCook');
    expect(root.querySelector('.display-name-paint')?.getAttribute('style')).toContain('Pulchra UnifrakturCook');
  });

  it('shows the channel icon and sender avatar alongside an embed notification', async () => {
    TestBed.configureTestingModule({imports:[MessageNotificationToast]});
    const fixture=TestBed.createComponent(MessageNotificationToast);
    const channel='data:image/png;base64,iVBORw0KGgo=', avatar='data:image/jpeg;base64,/9j/';
    fixture.componentRef.setInput('data',{displayName:'Morsbot',channelName:'General Chat',direct:false,
      anonymous:false,preview:'Embed message',artwork:channel,avatarArtwork:avatar});
    fixture.componentRef.setInput('onActivate',()=>{});
    await fixture.whenStable();
    const root:HTMLElement=fixture.nativeElement;
    expect(root.querySelector('img.channel-artwork')?.getAttribute('src')).toBe(channel);
    expect(root.querySelector('img.notification-avatar')?.getAttribute('src')).toBe(avatar);
    expect(root.querySelector('.heading')?.textContent?.trim()).toBe('Morsbot');
    expect(root.querySelector('.preview')?.textContent?.trim()).toBe('Embed message');
    fixture.destroy();
  });

  it('renders supplied custom emojis, keeps unknown shortcodes and rejects external preview images', async () => {
    TestBed.configureTestingModule({imports:[MessageNotificationToast]});
    const fixture=TestBed.createComponent(MessageNotificationToast);
    const image='data:image/png;base64,iVBORw0KGgo=';
    fixture.componentRef.setInput('data',{displayName:'Bob',channelName:'General',direct:false,anonymous:false,
      preview:':demoncat::freakylick: :unknown: :remote:',emojiArtwork:{demoncat:image,freakylick:image,remote:'https://example.com/image.png'}});
    fixture.componentRef.setInput('onActivate',()=>{});
    await fixture.whenStable();
    const root:HTMLElement=fixture.nativeElement;
    expect(root.querySelectorAll('.markdown-emoji').length).toBe(2);
    expect([...root.querySelectorAll('.markdown-emoji')].map(img=>img.getAttribute('src'))).toEqual([image,image]);
    expect(root.textContent).toContain(':unknown:');
    expect(root.textContent).toContain(':remote:');
    fixture.destroy();
  });
  it('renders markdown, mention labels and name styles without starting account services', async () => {
    TestBed.configureTestingModule({imports: [MessageNotificationToast]});
    const fixture = TestBed.createComponent(MessageNotificationToast);
    const activate = vi.fn(), dismiss = vi.fn();
    fixture.componentRef.setInput('data', {displayName: 'Bob', channelName: 'General', communityName: 'Friends', direct: false, anonymous: false,
      preview: 'Hello there', markdown: '**Hello** *there* <@11111111-1111-4111-8111-111111111111> [Spoiler]',
      mentions: {users: {'11111111-1111-4111-8111-111111111111': 'Alice'}},
      sender: {displayNameStyle: {effect: 'solid', colorStop1: '#ff9900', letterSpacing: 0}}});
    fixture.componentRef.setInput('onActivate', activate); fixture.componentRef.setInput('onDismiss', dismiss);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.preview strong')?.textContent).toBe('Hello');
    expect(root.querySelector('.preview em')?.textContent).toBe('there');
    expect(root.querySelector('.markdown-mention')?.textContent).toBe('Alice');
    expect(root.querySelector<HTMLElement>('.display-name-fill')?.style.color).toBe('rgb(255, 153, 0)');
    expect(root.querySelector('.community-name')?.textContent).toBe('Friends');
    expect(root.querySelector('.context, .open-label')).toBeNull();
    root.querySelector<HTMLButtonElement>('.notification-content')!.click(); expect(activate).toHaveBeenCalledOnce();
    root.querySelector<HTMLButtonElement>('.dismiss')!.click(); expect(dismiss).toHaveBeenCalledOnce();
    expect(activate).toHaveBeenCalledOnce();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.destroy();
  });

  it('keeps notification markup inert and suppresses anonymous name styling', async () => {
    TestBed.configureTestingModule({imports: [MessageNotificationToast]});
    const fixture = TestBed.createComponent(MessageNotificationToast);
    fixture.componentRef.setInput('data', {displayName: 'Anonymous', channelName: 'Group', direct: false, anonymous: true,
      preview: 'Message', markdown: '[Click](https://example.com) <img src=x onerror=alert(1)>',
      sender: {displayNameStyle: {effect: 'solid', colorStop1: '#ff9900', letterSpacing: 0}}});
    fixture.componentRef.setInput('onActivate', () => {});
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.preview a[href]')).toBeNull();
    expect(root.querySelector('.preview img')).toBeNull();
    expect(root.querySelector<HTMLElement>('.display-name-fill')?.style.color).toBe('');
    fixture.destroy();
  });
});
