import {Component, signal} from '@angular/core';
import {Location} from '@angular/common';
import type {WritableSignal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, convertToParamMap, provideRouter, Router} from '@angular/router';
import {BehaviorSubject,of} from 'rxjs';
import {vi} from 'vitest';
import type {AutomaticSetupState, CommunitySummary, PendingCommunitySummary} from '@core/interfaces/prototype-api';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityInvitePreview} from './community-invite-preview.component';

@Component({template: 'Community hub'})
class TestCommunityHub {}

describe('CommunityInvitePreview', () => {
  const previewState = (): AutomaticSetupState => ({
    phase: 'invite_preview',
    invite_uri: null,
    expires_at_unix_ms: Date.now() + 60_000,
    preview: {
      community_id: 'a'.repeat(64),
      community_name: 'Invited community',
      description: 'A private community',
      created_at_unix_ms: Date.UTC(2026, 8, 1),
      approval_required: true,
      approximate_member_count: 12,
      avatar_data_url: 'data:image/webp;base64,YXZhdGFy',
      banner_data_url: 'data:image/webp;base64,YmFubmVy',
    },
    pending_request: null,
  });

  let automatic: WritableSignal<AutomaticSetupState | null>;
  let busy: WritableSignal<boolean>;
  let submission: WritableSignal<'idle' | 'sending' | 'sent' | 'failed'>;
  let confirmAutomaticJoin: ReturnType<typeof vi.fn>;
  let cancelAutomaticJoin: ReturnType<typeof vi.fn>;
  let communities: WritableSignal<readonly CommunitySummary[]>;
  let activeCommunity: WritableSignal<CommunitySummary | null>;
  let selectCommunity: ReturnType<typeof vi.fn>;
  let startAutomaticConnection: ReturnType<typeof vi.fn>;
  let pendingCommunities: WritableSignal<readonly PendingCommunitySummary[]>;
  let cancelJoinRequest: ReturnType<typeof vi.fn>;
  let previewAutomaticInvite: ReturnType<typeof vi.fn>;

  const pendingRequest = (id = 'request_existing', network = 'a'.repeat(64)): PendingCommunitySummary => ({
    ...previewState().preview!, community_id: network, request_id: id, unavailable: false,
  });

  const savedCommunity = (network = 'a'.repeat(64)): CommunitySummary => ({
    community_id: 'community_saved', network_id: network, community_name: 'Invited community',
    admission_state: 'active', description: '', created_at_unix_ms: 1, has_avatar: false,
    has_banner: false, active: false, member_count: 1, unread_count: 0,
  });

  beforeEach(() => {
    automatic = signal<AutomaticSetupState | null>(previewState());
    previewAutomaticInvite = vi.fn(async () => {automatic.set(previewState());});
    busy = signal(false);
    submission = signal<'idle' | 'sending' | 'sent' | 'failed'>('idle');
    communities = signal<readonly CommunitySummary[]>([]);
    activeCommunity = signal<CommunitySummary | null>(null);
    pendingCommunities = signal<readonly PendingCommunitySummary[]>([]);
    cancelJoinRequest = vi.fn(async (id: string) => {
      pendingCommunities.update(rows => rows.filter(row => row.request_id !== id));
      if (!pendingCommunities().length) automatic.set(null);
    });
    selectCommunity = vi.fn(async (id: string) => {
      activeCommunity.set(communities().find(community => community.community_id === id) ?? null);
      return activeCommunity() !== null;
    });
    startAutomaticConnection = vi.fn();
    confirmAutomaticJoin = vi.fn(async () => {
      submission.set('sent');
      automatic.update((state) => state === null ? null : {...state, phase: 'waiting_for_approval'});
    });
    cancelAutomaticJoin = vi.fn(async () => {
      submission.set('idle');
      automatic.set(null);
    });
    TestBed.configureTestingModule({
      imports: [CommunityInvitePreview],
      providers: [
        provideRouter([{path: 'community-hub', component: TestCommunityHub}, {path: 'message-boards', component: TestCommunityHub}]),
        {provide: UiCoordinator, useValue: {unlocked: () => true}},
        {
          provide: PrototypeCoordinator,
          useValue: {
            automatic: automatic.asReadonly(),
            busy: busy.asReadonly(),
            joinRequestSubmission: submission.asReadonly(),
            confirmAutomaticJoin,
            cancelAutomaticJoin,
            communities: communities.asReadonly(),
            activeCommunity: activeCommunity.asReadonly(),
            profile: () => ({state: 'ready'}),
            selectCommunity,
            startAutomaticConnection,
            pendingCommunities: pendingCommunities.asReadonly(),
            cancelJoinRequest,
            previewAutomaticInvite,
            initialize: vi.fn(async () => {}),
          },
        },
      ],
    });
  });

  it('reads the secret fragment when the router matches an empty code after /join/', async () => {
    const secret = 'x'.repeat(21) + 'A';
    TestBed.overrideProvider(ActivatedRoute, {useValue: {
      fragment: of(secret), paramMap: of(convertToParamMap({code: ''})),
    }});
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(previewAutomaticInvite).toHaveBeenCalledExactlyOnceWith('https://pulchra.mors/join/#' + secret);
  });

  it('loads a direct invite URL without an in-memory preview and follows code changes', async () => {
    automatic.set(null);
    const params = new BehaviorSubject(convertToParamMap({code: 'first-code'}));
    TestBed.overrideProvider(ActivatedRoute, {useValue: {fragment:of(null),paramMap: params.asObservable()}});
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(previewAutomaticInvite).toHaveBeenCalledExactlyOnceWith('https://pulchra.mors/join/first-code');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Invited community');
    });
    params.next(convertToParamMap({code: 'second-code'}));
    await fixture.whenStable();
    expect(previewAutomaticInvite).toHaveBeenLastCalledWith('https://pulchra.mors/join/second-code');
    expect(confirmAutomaticJoin).not.toHaveBeenCalled();
  });

  it('shows progress instead of the previous community while loading a URL', async () => {
    const params = new BehaviorSubject(convertToParamMap({code: 'next-code'}));
    TestBed.overrideProvider(ActivatedRoute, {useValue: {fragment:of(null),paramMap: params.asObservable()}});
    let finish!: () => void;
    previewAutomaticInvite.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => {finish = resolve;});
      automatic.set(previewState());
    });
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    fixture.detectChanges();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Loading invitation');
    expect(fixture.nativeElement.textContent).not.toContain('Invited community');
    finish();
    await fixture.whenStable();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Invited community');
    });
  });

  it('keeps a failed invite on its page with Invite Unavailable and a Back button', async () => {
    automatic.set(null);
    previewAutomaticInvite.mockResolvedValueOnce(undefined);
    const params = new BehaviorSubject(convertToParamMap({code: 'expired-code'}));
    TestBed.overrideProvider(ActivatedRoute, {useValue: {fragment:of(null),paramMap: params.asObservable()}});
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Invite Unavailable');
    });
    expect(TestBed.inject(Router).url).not.toBe('/community-hub');
    expect(fixture.nativeElement.textContent).not.toContain('Request to join');
    findButton(fixture.nativeElement, 'Back').click();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/community-hub'));
  });

  it('clears the unavailable view when another invite code loads successfully', async () => {
    automatic.set(null);
    previewAutomaticInvite.mockResolvedValueOnce(undefined);
    const params = new BehaviorSubject(convertToParamMap({code: 'expired-code'}));
    TestBed.overrideProvider(ActivatedRoute, {useValue: {fragment:of(null),paramMap: params.asObservable()}});
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Invite Unavailable');
    });
    params.next(convertToParamMap({code: 'working-code'}));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Invited community');
      expect(fixture.nativeElement.textContent).not.toContain('Invite Unavailable');
    });
  });

  it('shows a submitted request and views it without submitting or cancelling again', async () => {
    automatic.update(state => state && {...state, phase: 'waiting_for_approval'});
    pendingCommunities.set([pendingRequest()]);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Request pending');
    expect(fixture.nativeElement.textContent).not.toContain('Request to join');
    findButton(fixture.nativeElement, 'View request').click();
    await fixture.whenStable();
    expect(confirmAutomaticJoin).not.toHaveBeenCalled();
    expect(cancelAutomaticJoin).not.toHaveBeenCalled();
    expect(cancelJoinRequest).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('recognizes a pending request while displaying another invite preview for that network', async () => {
    pendingCommunities.set([pendingRequest()]);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Request pending');
    expect(fixture.nativeElement.textContent).not.toContain('Request to join');
  });

  it('cancels only the matching submitted request and preserves requests for other communities', async () => {
    automatic.update(state => state && {...state, phase: 'waiting_for_approval'});
    pendingCommunities.set([pendingRequest(), pendingRequest('request_other', 'b'.repeat(64))]);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Cancel request').click();
    await fixture.whenStable();
    expect(cancelJoinRequest).toHaveBeenCalledExactlyOnceWith('request_existing');
    expect(cancelAutomaticJoin).not.toHaveBeenCalled();
    expect(pendingCommunities().map(row => row.request_id)).toEqual(['request_other']);
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('keeps the pending view when cancellation fails', async () => {
    automatic.update(state => state && {...state, phase: 'waiting_for_approval'});
    pendingCommunities.set([pendingRequest()]);
    cancelJoinRequest.mockResolvedValueOnce(undefined);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Cancel request').click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).not.toBe('/community-hub');
    expect(fixture.nativeElement.textContent).toContain('Request pending');
    expect(cancelAutomaticJoin).not.toHaveBeenCalled();
  });

  it('does not offer another submission if pending request details are temporarily unavailable', async () => {
    automatic.update(state => state && {...state, phase: 'waiting_for_approval'});
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(findButton(fixture.nativeElement, 'Cancel request').disabled).toBe(true);
    expect(findButton(fixture.nativeElement, 'View request').disabled).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain('Request to join');
  });

  it('does not block joining a different community', async () => {
    pendingCommunities.set([pendingRequest('request_other', 'b'.repeat(64))]);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Request pending');
    expect(findButton(fixture.nativeElement, 'Request to join').disabled).toBe(false);
  });

  it('offers Open community after approval without abandoning a submitted request as a draft', async () => {
    automatic.update(state => state && {...state, phase: 'complete'});
    const saved = savedCommunity();
    communities.set([saved]);
    activeCommunity.set(saved);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Open community').click();
    await fixture.whenStable();
    expect(cancelAutomaticJoin).not.toHaveBeenCalled();
    expect(confirmAutomaticJoin).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/message-boards');
  });

  it('returns from an approved invitation without cancelling its completed setup', async () => {
    automatic.update(state => state && {...state, phase: 'complete'});
    communities.set([savedCommunity()]);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Cancel').click();
    await fixture.whenStable();
    expect(cancelAutomaticJoin).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it.each([true, false])('offers Open community for an existing membership (approval required: %s)', async approval => {
    automatic.update(state => state?.preview ? {...state, preview: {...state.preview, approval_required: approval}} : state);
    communities.set([savedCommunity()]);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('You’re already a member');
    expect(root.textContent).not.toContain('Request to join');
    findButton(root, 'Open community').click();
    await fixture.whenStable();
    expect(cancelAutomaticJoin).toHaveBeenCalledOnce();
    expect(selectCommunity).toHaveBeenCalledExactlyOnceWith('community_saved');
    expect(cancelAutomaticJoin.mock.invocationCallOrder[0]).toBeLessThan(selectCommunity.mock.invocationCallOrder[0]!);
    expect(confirmAutomaticJoin).not.toHaveBeenCalled();
    expect(startAutomaticConnection).toHaveBeenCalledOnce();
    expect(TestBed.inject(Router).url).toBe('/message-boards');
  });

  it('does not confuse another community with the same name for an existing membership', async () => {
    communities.set([savedCommunity('b'.repeat(64))]);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Open community');
    expect(findButton(fixture.nativeElement, 'Request to join')).not.toBeNull();
  });

  it('opens an already selected membership without selecting it again', async () => {
    const saved = savedCommunity();
    communities.set([saved]);
    activeCommunity.set(saved);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Open community').click();
    await fixture.whenStable();
    expect(cancelAutomaticJoin).toHaveBeenCalledOnce();
    expect(selectCommunity).not.toHaveBeenCalled();
    expect(confirmAutomaticJoin).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/message-boards');
  });

  it('returns to the hub to show an opening failure instead of leaving an empty preview', async () => {
    communities.set([savedCommunity()]);
    selectCommunity.mockResolvedValueOnce(false);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Open community').click();
    await fixture.whenStable();
    expect(confirmAutomaticJoin).not.toHaveBeenCalled();
    expect(startAutomaticConnection).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('centers the reusable community card on a dedicated invite page', async () => {
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.textContent).not.toContain('Review the community details before requesting access.');
    expect(getComputedStyle(root.querySelector('#invite-preview-title')!).whiteSpace).toBe('nowrap');
    expect(root.textContent).toContain('You’ve been invited to join');
    expect(root.textContent).toContain('Invited community');
    expect(root.textContent).toContain('A private community');
    expect(root.textContent).toContain('12 members');
    expect(root.textContent).toContain('Sep 2026');
    expect(root.querySelector('community-card')).not.toBeNull();
    expect(getComputedStyle(root.querySelector('.invite-preview-page')!).placeItems).toBe('center');
  });

  it('presents automatic admission as Join community without asking for approval', async () => {
    automatic.update((state) => state && state.preview ? {...state, preview: {...state.preview, approval_required: false}} : state);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Request to join');
    findButton(fixture.nativeElement, 'Join community').click();
    await fixture.whenStable();
    expect(confirmAutomaticJoin).toHaveBeenCalledOnce();
  });

  it('returns to the hub after delivering the join request', async () => {
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();

    findButton(fixture.nativeElement, 'Request to join').click();
    await fixture.whenStable();

    expect(confirmAutomaticJoin).toHaveBeenCalledOnce();
    expect(automatic()?.phase).toBe('waiting_for_approval');
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('keeps the preview open and explains a failed request', async () => {
    confirmAutomaticJoin.mockImplementationOnce(async () => submission.set('failed'));
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();

    findButton(fixture.nativeElement, 'Request to join').click();
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain(
      'could not confirm that your request was delivered',
    );
    expect(fixture.nativeElement.textContent).toContain('Invited community');
    expect(findButton(fixture.nativeElement, 'Request to join')).not.toBeNull();
  });

  it('shows sending progress before returning to the hub', async () => {
    let finishRequest: (() => void) | undefined;
    confirmAutomaticJoin.mockImplementationOnce(async () => {
      submission.set('sending');
      await new Promise<void>((resolve) => (finishRequest = resolve));
      submission.set('sent');
      automatic.update((state) => state === null ? null : {...state, phase: 'waiting_for_approval'});
    });
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();

    findButton(fixture.nativeElement, 'Request to join').click();
    await new Promise((resolve) => window.setTimeout(resolve));
    fixture.detectChanges();

    expect(findButton(fixture.nativeElement, 'Sending request…').disabled).toBe(true);
    finishRequest?.();
    await new Promise((resolve) => window.setTimeout(resolve));
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('cancels a member preview and restores the source community and channel URL', async () => {
    const source = {...savedCommunity('b'.repeat(64)), community_id: 'community_source'};
    communities.set([savedCommunity(), source]);
    vi.spyOn(TestBed.inject(Location), 'getState').mockReturnValue({inviteReturn: {
      url: '/message-boards?selectedChannelID=channel_source&channelTab=messages', communityId: source.community_id,
    }});
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Cancel').click();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/message-boards?selectedChannelID=channel_source&channelTab=messages'));
    expect(cancelAutomaticJoin).toHaveBeenCalledOnce();
    expect(selectCommunity).toHaveBeenCalledExactlyOnceWith(source.community_id);
    expect(startAutomaticConnection).toHaveBeenCalledOnce();
  });

  it('keeps the invite page if cleanup fails before returning to message boards', async () => {
    const source = savedCommunity();
    communities.set([source]);
    vi.spyOn(TestBed.inject(Location), 'getState').mockReturnValue({inviteReturn: {
      url: '/message-boards', communityId: source.community_id,
    }});
    cancelAutomaticJoin.mockResolvedValueOnce(undefined);
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Cancel').click();
    await fixture.whenStable();
    expect(selectCommunity).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).not.toBe('/message-boards');
    expect(automatic()?.phase).toBe('invite_preview');
  });

  it('discards an unsubmitted preview and returns to the hub on cancel', async () => {
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();

    findButton(fixture.nativeElement, 'Cancel').click();
    await fixture.whenStable();

    expect(cancelAutomaticJoin).toHaveBeenCalledOnce();
    expect(automatic()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('returns to the hub while native cancellation is still pending', async () => {
    let finish!: () => void;
    cancelAutomaticJoin.mockImplementationOnce(async () => {
      busy.set(true);
      await new Promise<void>(resolve => {finish = resolve;});
      automatic.set(null);
      busy.set(false);
    });
    const fixture = TestBed.createComponent(CommunityInvitePreview);
    await fixture.whenStable();
    findButton(fixture.nativeElement, 'Cancel').click();
    try {
      await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/community-hub'));
      expect(busy()).toBe(true);
      expect(automatic()?.phase).toBe('invite_preview');
    } finally { finish(); }
    await fixture.whenStable();
  });
});

function findButton(root: HTMLElement, copy: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find((item) =>
    item.textContent?.includes(copy),
  );
  if (button === undefined) throw new Error(`Missing button: ${copy}`);
  return button;
}
