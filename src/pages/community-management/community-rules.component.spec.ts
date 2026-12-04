import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {provideRouter} from '@angular/router';
import axe from 'axe-core';
import {CommunityRulesComponent} from './community-rules.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {EmojiShortcodeService} from '@core/services/emoji-shortcode.service';
import {UserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';

describe('Community rules Markdown editor', () => {
  it('shows shared skeletons while rules are unavailable', async () => {
    TestBed.configureTestingModule({providers: [
      {provide: CommunityManagementContext, useValue: {scope: () => ({id: 'community'})}},
      {provide: CommunityRulesService, useValue: {watchEditor: vi.fn(), rules: signal(null)}},
    ]});
    const fixture = TestBed.createComponent(CommunityRulesComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('app-skeleton-layout app-skeleton').length).toBeGreaterThan(1);
    expect(root.textContent).not.toContain('Loading');
    expect(root.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Loading rules');
  });
  it('keeps authored headings accessible and uses multiline composer formatting without a send action', async () => {
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: CommunityManagementContext, useValue: {scope: () => ({id: 'community'})}},
      {provide: CommunityRulesService, useValue: {watchEditor: vi.fn(), rules: signal({kind: 'rules', enabled: false, accepted: true, can_manage: true,
        revision: null, policy_revision: '1', markdown: '# Rules\nBe **kind**.'})}},
      {provide: MessageBoardService, useValue: {boardChannels: () => []}},
      {provide: EmojiShortcodeService, useValue: {revision: signal(0), resolve: () => undefined}},
      {provide: UserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
      {provide: ChannelService, useValue: {getChannelByID: () => undefined}},
      {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
    ]});
    const fixture = TestBed.createComponent(CommunityRulesComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('message-composer strong')?.textContent).toBe('kind');
    expect(root.querySelector('.rules-preview')).toBeNull();
    expect(root.querySelector('.section-header p')).toBeNull();
    const saveButton = [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Save changes')!;
    expect(saveButton).toBeDefined();
    expect(root.querySelector('[aria-label="Send message"]')).toBeNull();
    const checkbox = root.querySelector<HTMLButtonElement>('hlm-checkbox [role=checkbox]')!;
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
    checkbox.click();
    await fixture.whenStable();
    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    expect(fixture.componentInstance.enabled.value).toBe(true);
    expect(saveButton.textContent?.trim()).toBe('Save changes');
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    editor.focus();
    const range = document.createRange();
    range.setStart(editor.querySelector('strong')!.firstChild!, 2); range.collapse(true);
    document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(range);
    const enter = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
    editor.dispatchEvent(enter);
    expect(fixture.componentInstance.markdown()).toContain('**ki**\n**nd**');
    await fixture.whenStable();
    expect((await axe.run(root, {runOnly: ['heading-order', 'label', 'button-name']})).violations).toEqual([]);
    fixture.componentInstance.markdown.set('Aé😀');
    await fixture.whenStable();
    expect(root.textContent).toContain('3 of 16384 characters');
    expect(root.textContent).not.toContain('bytes');
    fixture.componentInstance.markdown.set('é'.repeat(8193));
    await fixture.whenStable();
    expect(root.textContent).toContain('Rules text is too long. Shorten it before saving.');
    expect(saveButton.disabled).toBe(true);
    fixture.componentInstance.markdown.set('Short rules');
    await fixture.whenStable();
    expect(root.textContent).not.toContain('Rules text is too long.');
    expect(saveButton.disabled).toBe(false);
  });
});
