import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {signal} from '@angular/core';
import {provideRouter} from '@angular/router';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {UserService} from '@core/services/user.service';
import {BlockService} from '@core/services/block.service';
import {PresenceService} from '@core/services/presence.service';
import {BotCommandsService, type BotCommand} from '@core/services/bot-commands.service';
import {CommandChoicePicker} from './command-choice-picker.component';

describe('Command argument entity picker', () => {
  it('resolves member identities to live display names in the popup and selected field', async () => {
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    const own = '1'.repeat(64), other = '2'.repeat(64);
    const myUser = signal({userID: '11111111-1111-4111-8111-111111111111', displayName: 'Pulchra', username: 'owner'});
    const member = signal({displayName: 'Test User', username: 'testuser'});
    const retain = vi.fn(() => () => {});
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: BotCommandsService, useValue: {choices: vi.fn(async () => ({choices: [
        {label: 'You', value: own}, {label: 'Member', value: other}], next: null}))}},
      {provide: MessageBoardService, useValue: {currentUser: () => ({userID: `profile05_${own}`}), userByID: () => null}},
      {provide: UserService, useValue: {myUser, getUserByID: () => member()}},
      {provide: CommunityProfileService, useValue: {retain, isBot: () => false, accountID: () => '22222222-2222-4222-8222-222222222222'}},
      {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
    ]});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'daily_streak set', description: 'Set streak',
      options: [{name: 'user', description: 'Choose a member', kind: 'user', required: true}]};
    const fixture = TestBed.createComponent(CommandChoicePicker);
    fixture.componentRef.setInput('command', command);
    fixture.componentRef.setInput('option', command.options[0]);
    fixture.componentRef.setInput('channelID', `channel05_${'c'.repeat(64)}`);
    fixture.componentRef.setInput('controlId', 'member-argument');
    fixture.componentRef.setInput('helpId', 'member-help');
    const selected = vi.fn((value: string) => fixture.componentRef.setInput('value', value));
    fixture.componentInstance.valueChange.subscribe(selected);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click();
    await fixture.whenStable();
    await vi.waitFor(() => expect(document.querySelectorAll('.choice-item')).toHaveLength(2));
    const items = [...document.querySelectorAll<HTMLElement>('.choice-item')];
    expect(items.map(item => item.querySelector('.display-name-fill')?.textContent?.trim())).toEqual(['Pulchra', 'Test User']);
    expect(items.every(item => item.querySelector('.pfp'))).toBe(true);
    expect(retain).toHaveBeenCalledWith(other);
    items[1].click(); await fixture.whenStable();
    expect(selected).toHaveBeenLastCalledWith(other);
    expect(fixture.nativeElement.querySelector('button').textContent).toContain('Test User');
    expect(fixture.nativeElement.querySelector('button .pfp')).not.toBeNull();
    member.set({displayName: 'Updated Name', username: 'testuser'}); await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button').textContent).toContain('Updated Name');
    expect(fixture.componentInstance.matchesSearch(other, 'Updated Name')).toBe(true);
    expect(fixture.componentInstance.matchesSearch(other, 'testuser')).toBe(true);
    expect(fixture.componentInstance.matchesSearch(other, 'unmatched')).toBe(false);
    fixture.destroy();
  });
  it('keeps search and loading inside the popup, then selects a labeled channel', async () => {
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    const channel = 'c'.repeat(64);
    let resolve!: (page: {choices: {label: string; value: string}[]; next: null}) => void;
    const choices = vi.fn(() => new Promise<{choices: {label: string; value: string}[]; next: null}>(done => resolve = done));
    TestBed.configureTestingModule({providers: [
      {provide: BotCommandsService, useValue: {choices}},
      {provide: MessageBoardService, useValue: {boardChannels: signal([])}},
    ]});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'morsbot clear', description: 'Clear messages',
      options: [{name: 'channel', description: 'Channel to clear', kind: 'channel', required: false}]};
    const fixture = TestBed.createComponent(CommandChoicePicker);
    fixture.componentRef.setInput('command', command);
    fixture.componentRef.setInput('option', command.options[0]);
    fixture.componentRef.setInput('channelID', `channel05_${channel}`);
    fixture.componentRef.setInput('controlId', 'channel-argument');
    fixture.componentRef.setInput('helpId', 'channel-help');
    fixture.componentRef.setInput('value', '');
    const selected = vi.fn((value: string) => fixture.componentRef.setInput('value', value));
    fixture.componentInstance.valueChange.subscribe(selected);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('input[type="search"]')).toBeNull();
    expect(root.textContent).not.toContain('Loading choices');
    root.querySelector<HTMLButtonElement>('button')!.click();
    await fixture.whenStable();
    await vi.waitFor(() => expect(choices).toHaveBeenCalled());
    const popup = document.querySelector<HTMLElement>('hlm-popover-content')!;
    expect(popup.textContent).toContain('Loading choices');
    resolve({choices: [{label: 'General', value: channel}], next: null});
    await vi.waitFor(() => expect(popup.textContent).not.toContain('Loading choices'));
    expect(popup.querySelector('ng-icon[name="lucideHash"]')).not.toBeNull();
    popup.querySelector<HTMLElement>('[role="option"]:last-child')!.click();
    await fixture.whenStable();
    expect(selected).toHaveBeenLastCalledWith(channel);
    expect(root.querySelector('button')!.textContent).toContain('General');
    expect(root.querySelector('button ng-icon[name="lucideHash"]')).not.toBeNull();
    await vi.waitFor(() => expect(document.querySelector('hlm-popover-content')).toBeNull());
    root.querySelector<HTMLButtonElement>('button')!.click();
    await fixture.whenStable();
    const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', keyCode: 36, bubbles: true}));
    search.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', keyCode: 13, bubbles: true}));
    await fixture.whenStable();
    expect(selected).toHaveBeenLastCalledWith(channel);
    await vi.waitFor(() => expect(document.querySelector('hlm-popover-content')).toBeNull());
  });
});
