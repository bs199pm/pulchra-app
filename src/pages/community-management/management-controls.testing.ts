import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {ApplicationRef} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';

/** Keep the real shared user display while isolating its profile transport in management tests. */
export const managementUserDisplayProviders = [
  {provide: MessageBoardService, useValue: {userByID: () => null, currentUser: () => null}},
  {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide: CommunityProfileService, useValue: {retain: () => () => {}, accountID: () => undefined, isBot: () => false}},
  {provide: UserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
  {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
  {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
];

/** Exercise the shared dropdown through its trigger and portalled options. */
export async function openSelect(root: HTMLElement, selector: string): Promise<HTMLElement[]> {
  // JSDOM has no layout engine. Native harness checks real scrolling and popup geometry.
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
  if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const trigger = root.querySelector<HTMLButtonElement>(selector)!;
  if (trigger.disabled) throw new Error(`Select is disabled: ${selector}`);
  trigger.click();
  await TestBed.inject(ApplicationRef).whenStable();
  return [...document.querySelectorAll<HTMLElement>('hlm-select-item')];
}

export function optionValue(option: HTMLElement): unknown {
  return option.getAttribute('data-value');
}

export async function chooseSelect(root: HTMLElement, selector: string, value: string): Promise<void> {
  const options = await openSelect(root, selector);
  const option = options.find(option => optionValue(option) === value);
  if (!option || option.getAttribute('aria-disabled') === 'true') throw new Error(`Unavailable option: ${value}`);
  option.click();
  await TestBed.inject(ApplicationRef).whenStable();
}
