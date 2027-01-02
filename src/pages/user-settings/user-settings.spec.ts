import {AccountSecurityService} from '@core/services/account-security.service';
import {PULCHRA_AUTHENTICATION_CLIENT} from '@core/services/authentication-client';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {SETTINGS_SEARCH} from './settings-search';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, Router, convertToParamMap, provideRouter} from '@angular/router';
import {of} from 'rxjs';
import {toast} from '@spartan-ng/brain/sonner';
import {ApiService} from '@core/services/api.service';
import {BlockService} from '@core/services/block.service';
import {MediaService} from '@core/services/media.service';
import {UserService, type User} from '@core/services/user.service';
import {UserSettingsService} from '@core/services/user-settings.service';
import {UserSettingsComponent} from './user-settings';
import {GradientEditorComponent, gradientLayerForm} from './gradient-editor.component';
import {defaultNameGradient} from '@core/utils/name-gradient';
import {By} from '@angular/platform-browser';

describe('profile settings session isolation', () => {
  beforeEach(() => { vi.spyOn(toast, 'success').mockReturnValue('settings-saved'); });
  afterEach(() => { vi.restoreAllMocks(); });
  function setup(tab = 'profile') {
    const session = signal('account-a:1');
    const updateProfile = vi.fn().mockResolvedValue({});
    const updateSettings = vi.fn().mockResolvedValue({});
    let finishUpload!: (asset: {mediaID: string}) => void;
    const upload = vi.fn(() => new Promise<{mediaID: string}>(resolve => { finishUpload = resolve; }));
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: {sessionToken: session}},
      {provide: UserService, useValue: {myUser: signal(null), updateOwnUserProfile: updateProfile}},
      {provide: UserSettingsService, useValue: {updateOwnUserSettings: updateSettings}},
      {provide: MediaService, useValue: {uploadProfileImage: upload, getMediaAssetByID: () => undefined}},
      {provide: BlockService, useValue: {blockedUsers: signal([])}},
      {provide: ActivatedRoute, useValue: {queryParamMap: of(convertToParamMap({tab}))}},
      {provide: Router, useValue: {navigate: vi.fn()}},
    ]});
    const component = TestBed.runInInjectionContext(() => new UserSettingsComponent());
    component.loading.set(false);
    component.form.controls.displayName.setValue('My edited profile');
    component.avatarFile.set(new File(['image'], 'avatar.png', {type: 'image/png'}));
    return {component, session, updateProfile, updateSettings, finish: () => finishUpload({mediaID: '00000000-0000-4000-8000-000000000001'})};
  }

  it('opens Profile for a retired Storage link and removes Storage from navigation and search', () => {
    const {component} = setup('storage');
    expect(component.activeTab()).toBe('profile');
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([], expect.objectContaining({
      queryParams: {tab: 'profile'}, replaceUrl: true
    }));
    expect(component.sections.map(section => section.label)).not.toContain('Storage');
    expect(SETTINGS_SEARCH.some(item => item.tab.toString() === 'storage')).toBe(false);
  });

  it('opens Manage devices directly below Security from a devices link', () => {
    const {component}=setup('devices');
    expect(component.activeTab()).toBe('devices');
    const security=component.sections.findIndex(section=>section.id==='security');
    expect(component.sections[security+1].id).toBe('devices');
    component.ngOnDestroy();
  });

  it('validates the typing indicator word', () => {
    const {component} = setup();
    const word = component.form.controls.typingIndicator;
    expect(word.value).toBe('typing');
    for (const value of ['', 'Venting', 'two words', 'word1', 'a'.repeat(21)]) {word.setValue(value); expect(word.invalid).toBe(true);}
    for (const value of ['venting', 'a'.repeat(20)]) {word.setValue(value); expect(word.valid).toBe(true);}
  });

  it('does not apply an old edit after its image upload crosses account sessions', async () => {
    const test = setup();
    const save = test.component.save();
    test.session.set('account-b:2');
    test.finish();
    await save;
    expect(test.updateProfile).not.toHaveBeenCalled();
    expect(test.updateSettings).not.toHaveBeenCalled();
    expect(test.component.saveSuccess()).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('does not apply an abandoned editor after the component is destroyed', async () => {
    const test = setup();
    const save = test.component.save();
    test.component.ngOnDestroy();
    test.finish();
    await save;
    expect(test.updateProfile).not.toHaveBeenCalled();
    expect(test.updateSettings).not.toHaveBeenCalled();
  });

  it('saves only supported profile preferences from the copied editor', async () => {
    const test = setup();
    test.component.avatarFile.set(null);
    expect(test.component.form.controls.storiesPermission.value).toBe('anyone');
    test.component.form.controls.postsPermission.setValue('followers');
    test.component.form.controls.storiesPermission.setValue('nobody');
    test.component.form.controls.postSharingEnabled.setValue(false);
    test.component.form.controls.followApprovalRequired.setValue(true);
    test.component.form.controls.presenceVisible.setValue(false);
    await test.component.save();
    expect(test.updateSettings).toHaveBeenCalledExactlyOnceWith({
      dmPermission: 'anyone', profileChatPermission: 'followers', postsPermission: 'followers', storiesPermission: 'nobody',
      postSharingEnabled: false, postViewCountsPublic: true, followApprovalRequired: true,
    });
    expect(test.component.saveSuccess()).toBe(true);
    expect(test.updateProfile).toHaveBeenCalledWith(expect.objectContaining({presenceVisible:false}));
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Settings saved', {
      description: 'Your public profile and preferences are up to date.',
    });
  });

  it('uses parsed colors in previews, swatches, and saved profile fields without losing alpha', async () => {
    const {component, updateProfile} = setup();
    component.avatarFile.set(null);
    component.form.patchValue({displayNameFill: 'gradient', avatarBackgroundColor: 'rebeccapurple',
      glowEnabled: true, glowColor: 'rgba(255, 0, 0, 0.5)', outlineEnabled: true,
      outlineColor: 'hwb(0 0% 0%)', accentColor: 'oklch(1 0 0)',
      secondaryAccentColor: 'transparent', pageBackgroundColor: 'rgb(0 0 0 / 50%)'});
    component.form.controls.gradientLayers.at(0).controls.stops.patchValue([
      {color: 'rgb(236, 72, 153)'}, {color: 'hsl(120 100% 50%)'}, {color: '#abcd'}]);
    expect(component.form.valid).toBe(true);
    expect(component.previewDisplayNameStyleLayers()?.fill['background-image'].match(/#[0-9a-f]+/g))
      .toEqual(['#ec4899', '#00ff00', '#aabbccdd']);
    await component.save();
    expect(updateProfile).toHaveBeenCalledWith(expect.objectContaining({
      profilePicture: {backgroundColor: '#663399'},
      displayNameStyle: expect.objectContaining({colorStop1: '#ec4899', colorStop2: '#00ff00',
        layers: [expect.objectContaining({stops: [
          {color:'#ec4899',position:0}, {color:'#00ff00',position:57}, {color:'#aabbccdd',position:100}]} )], glowColor: '#ff000080', outlineColor: '#ff0000'}),
      profileTheme: expect.objectContaining({accentColor: '#ffffff', secondaryAccentColor: '#00000000',
        pageBackgroundColor: '#00000080'}),
    }));
  });

  it('reports an invalid color while editing and blocks save until it is corrected', async () => {
    const {component, updateProfile} = setup();
    component.avatarFile.set(null);
    component.form.controls.displayNameFill.setValue('gradient');
    const control = component.form.controls.gradientLayers.at(0).controls.stops.at(1).controls.color;
    control.setValue('rgb(not a color)');
    control.markAsDirty();
    expect(component.colorInvalid(control)).toBe(true);
    await component.save();
    expect(updateProfile).not.toHaveBeenCalled();
    control.setValue('hsl(120 100% 50%)');
    expect(component.colorInvalid(control)).toBe(false);
    await component.save();
    expect(updateProfile).toHaveBeenCalledOnce();
  });

  it('uses zero for static and signed speeds for animation in preview and saved settings', async () => {
    const {component, updateProfile} = setup();
    component.avatarFile.set(null);
    component.form.controls.displayNameFill.setValue('gradient');
    for (const speed of [-10, -1, 0, 1, 10]) {
      component.form.controls.gradientLayers.at(0).controls.animationSpeed.setValue(speed);
      expect(component.form.valid).toBe(true);
      expect(component.previewDisplayNameStyleLayers()?.fill['animation']).toBe(speed === 0
        ? 'none' : `display-name-gradient-loop-0 ${12 - Math.abs(speed)}s linear infinite${speed < 0 ? ' reverse' : ''}`);
      await component.save();
      expect(updateProfile).toHaveBeenLastCalledWith(expect.objectContaining({displayNameStyle:
        expect.objectContaining({layers: [expect.objectContaining({animationSpeed: speed})]})}));
    }
  });

  it('saves independent speeds and blend modes and blocks out-of-range speeds', async () => {
    const {component, updateProfile} = setup();
    component.avatarFile.set(null);
    component.form.controls.displayNameFill.setValue('gradient');
    const layers = component.form.controls.gradientLayers;
    layers.at(0).controls.animationSpeed.setValue(10);
    layers.at(0).controls.blendMode.setValue('multiply');
    layers.push(gradientLayerForm({...defaultNameGradient(), animationSpeed: 2, blendMode: 'screen'}));
    layers.push(gradientLayerForm({...defaultNameGradient(), animationSpeed: 0}));
    await component.save();
    expect(updateProfile.mock.lastCall?.[0].displayNameStyle.layers.map((layer: {animationSpeed: number}) => layer.animationSpeed)).toEqual([10, 2, 0]);
    expect(updateProfile.mock.lastCall?.[0].displayNameStyle.layers.map((layer: {blendMode: string}) => layer.blendMode)).toEqual(['multiply', 'screen', 'normal']);
    updateProfile.mockClear();
    layers.at(1).controls.animationSpeed.setValue(11);
    await component.save();
    expect(updateProfile).not.toHaveBeenCalled();
  });
});

describe('profile settings loading', () => {
  const profile = (displayName: string) => ({userID: 'a'.repeat(64), username: 'alice',
    displayName, creationTimestamp: 1700000000, profilePicture: {backgroundColor: '#9333ea'}} as User);
  const settings = {dmPermission: 'anyone', profileChatPermission: 'followers',
    postsPermission: 'anyone', storiesPermission: 'anyone', postSharingEnabled: true, postViewCountsPublic: true};

  function setup(fullTemplate = false) {
    const session = signal('restoring:1');
    const user = signal<User | null>(null);
    const reads: {resolve: (user: User | null) => void; reject: (error: Error) => void}[] = [];
    const loadMyUser = vi.fn(() => new Promise<User | null>((resolve, reject) => reads.push({resolve, reject})));
    const update = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: {sessionToken: session}},
      {provide: UserService, useValue: {myUser: user, loadMyUser, updateOwnUserProfile: update}},
      {provide: UserSettingsService, useValue: {getOwnUserSettings: async () => settings, updateOwnUserSettings: vi.fn().mockResolvedValue({})}},
      {provide: MediaService, useValue: {getMediaAssetByID: () => undefined}},
      {provide: BlockService, useValue: {blockedUsers: signal([]), listBlockedUsers: async () => ({cursor: null})}},
      {provide: AccountSecurityService, useValue: {status: async () => ({mfa_enabled:false, windows_hello:false, pin:false, lock_on_blur:true})}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {windowsHelloAvailability: async () => ({kind:'unavailable'})}},
      ...(fullTemplate ? [provideRouter([])] : [
        {provide: ActivatedRoute, useValue: {snapshot:{paramMap:convertToParamMap({})},queryParamMap: of(convertToParamMap({tab: 'profile'}))}},
        {provide: Router, useValue: {navigate: vi.fn()}},
      ]),
    ]});
    if (!fullTemplate) TestBed.overrideComponent(UserSettingsComponent, {set: {template: '{{ loading() }} {{ previewInitials() }}', imports: []}});
    const fixture = TestBed.createComponent(UserSettingsComponent);
    return {fixture, component: fixture.componentInstance, session, user, reads, update};
  }

  it('opens desktop setup from the installation tab without saving the profile', async ({onTestFinished}) => {
    if (innerWidth < 1024) {
      const {page} = await import('vitest/browser');
      const original = [innerWidth, innerHeight] as const;
      onTestFinished(async () => { await page.viewport(...original); });
      await page.viewport(1280, 800);
    }
    const open = vi.fn().mockResolvedValue(undefined);
    const state = {currentVersion:'1.2.3',latestVersion:null,phase:'idle',available:false,revision:1,checking:false,checkResult:null,error:null};
    const check = vi.fn()
      .mockResolvedValueOnce({...state,revision:2,checkResult:'success'})
      .mockResolvedValueOnce({...state,revision:3,checkResult:'failed'})
      .mockResolvedValueOnce({...state,revision:4,checkResult:'success',available:true,phase:'available',latestVersion:'1.2.4'});
    const set=vi.fn(async (enabled:boolean)=>enabled);
    const folder=vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('pulchraDesktop', {manageInstallation: open,openInstallationFolder:folder,updates:{state:async()=>state,check,onChange:()=>()=>{}},
      errorReporting:{state:async()=>({enabled:false,available:true}),set}});
    try {
      const test = setup(true);
      await test.fixture.whenStable();
      const root = test.fixture.nativeElement as HTMLElement;
      const tab = Array.from(root.querySelectorAll('a')).find(link => link.textContent?.includes('Manage installation'));
      expect(tab).toBeDefined();
      tab!.click();
      await vi.waitFor(() => expect(test.component.activeTab()).toBe('installation'));
      await test.fixture.whenStable();
      const updates=root.querySelector<HTMLElement>('#desktop-updates')!;
      expect(updates.textContent).toContain('Current version 1.2.3');
      const button=updates.querySelector<HTMLButtonElement>('#check-updates')!;
      for (const message of ['You’re up to date.', 'Couldn’t check for updates.', 'Version 1.2.4 is available.']) {
        button.click();
        await vi.waitFor(()=>expect(updates.textContent).toContain(message));
      }
      expect(check).toHaveBeenCalledTimes(3);
      expect(Array.from(updates.querySelectorAll('button'))).toEqual([button]);
      const toggle=root.querySelector<HTMLElement>('#share-error-reports')!;
      expect(test.component.reportErrors()).toBe(false);
      expect(set).not.toHaveBeenCalled();
      for (const enabled of [true,false]) {
        toggle.click();
        await vi.waitFor(()=>expect(test.component.reportErrors()).toBe(enabled));
        expect(set).toHaveBeenLastCalledWith(enabled);
        await test.fixture.whenStable();
      }
      expect(open).not.toHaveBeenCalled();
      root.querySelector<HTMLButtonElement>('#manage-installation')!.click();
      expect(open).toHaveBeenCalledOnce();
      const reveal=root.querySelector<HTMLButtonElement>('#manage-installation + #open-installation-folder')!;
      expect(reveal.textContent).toContain('Open installation folder');
      reveal.click();
      expect(folder).toHaveBeenCalledExactlyOnceWith();
      expect(open).toHaveBeenCalledOnce();
      folder.mockRejectedValueOnce(new Error('failed'));
      reveal.click();
      await test.fixture.whenStable();
      expect(root.textContent).toContain('Could not open the installation folder.');
      expect(root.querySelector('[aria-label="Save changes"]')).toBeNull();
      expect(test.update).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('searches from the action bar and highlights settings including account deletion without losing edits', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.form.controls.displayName.setValue('Unsaved name');
    const template = TestBed.inject(HeaderContent).search()!;
    const view = template.createEmbeddedView({});
    view.detectChanges();
    const search = view.rootNodes.find(node => node instanceof HTMLElement) as HTMLElement;
    document.body.append(search);
    try {
      const input = search.querySelector('input')!;
      input.value = 'online'; input.dispatchEvent(new Event('input'));
      view.detectChanges();
      expect(search.querySelector('[role="option"]')?.textContent).toContain('Share presence');
      (search.querySelector('[role="option"]') as HTMLButtonElement).click();
      await test.fixture.whenStable();
      expect(test.component.activeTab()).toBe('privacy');
      expect(test.fixture.nativeElement.querySelector('[data-settings-search-highlight]')?.textContent).toContain('Share presence');
      expect(test.component.form.controls.displayName.value).toBe('Unsaved name');
      expect(test.update).not.toHaveBeenCalled();
      input.value = 'zzzzzz'; input.dispatchEvent(new Event('input')); view.detectChanges();
      expect(search.textContent).toContain('No matching settings');
      input.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'})); view.detectChanges();
      expect(input.getAttribute('aria-expanded')).toBe('false');
      input.value = 'font'; input.dispatchEvent(new Event('input')); view.detectChanges();
      input.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', cancelable:true}));
      input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', cancelable:true}));
      await test.fixture.whenStable();
      expect(test.component.activeTab()).toBe('name-style');
      expect(test.fixture.nativeElement.querySelector('[data-settings-search-highlight] #name-font-heading')).not.toBeNull();
      for (const query of ['security', 'delete', 'remove account']) {
        input.value = query; input.dispatchEvent(new Event('input')); view.detectChanges();
        expect(search.textContent).toContain('Delete account');
      }
      const deletion = [...search.querySelectorAll<HTMLButtonElement>('[role="option"]')]
        .find(option => option.textContent?.includes('Delete account'))!;
      deletion.click();
      await test.fixture.whenStable();
      expect(test.component.activeTab()).toBe('security');
      const highlighted = test.fixture.nativeElement.querySelector('[data-settings-search-highlight]');
      expect(highlighted?.querySelector('#security-delete-label')?.textContent).toBe('Delete account');
      expect(highlighted?.querySelector('button')?.textContent).toBe('Delete account');
      expect(test.fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();

    } finally { view.destroy(); search.remove(); test.fixture.destroy(); vi.unstubAllGlobals(); }
    expect(TestBed.inject(HeaderContent).search()).toBeNull();
  });

  it('updates the backing color on the page and beside the picker before saving', async ({onTestFinished}) => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('theme');
    test.component.backgroundPreviewUrl.set('blob:preview');
    await test.fixture.whenStable();
    const root: HTMLElement = test.fixture.nativeElement;
    const picker = root.querySelector<HTMLInputElement>('[aria-label="Choose image backing color"]')!;
    picker.value = '#4000ff';
    picker.dispatchEvent(new Event('input'));
    await test.fixture.whenStable();
    for (const selector of ['.settings-page-background', '.backing-color-preview']) {
      expect(root.querySelector<HTMLElement>(selector)?.style.backgroundColor).toBe('rgb(64, 0, 255)');
    }
    expect(root.querySelector('.backing-color-preview img')?.getAttribute('src')).toBe('blob:preview');
    expect(test.update).not.toHaveBeenCalled();
  });

  it.runIf(typeof ResizeObserver !== 'undefined')('aligns the settings column with the profile panel', async () => {
    const {page} = await import('vitest/browser');
    const original = [innerWidth, innerHeight] as const;
    try {
      await page.viewport(1920, 900);
      const test = setup(true);
      const root: HTMLElement = test.fixture.nativeElement;
      root.style.cssText = 'position:fixed;inset:0';
      await test.fixture.whenStable();
      test.reads[0].resolve(profile('Alice Example'));
      await vi.waitFor(() => expect(test.component.loading()).toBe(false));
      const workspace = root.querySelector<HTMLElement>('.settings-workspace')!;
      const column = root.querySelector<HTMLElement>('.settings-shell')!;
      test.component.backgroundPreviewUrl.set('blob:preview');
      await test.fixture.whenStable();
      const background = root.querySelector<HTMLElement>('.settings-page-background')!;
      const checkBackground = (headerHeight: number) => {
        root.style.setProperty('--site-header-height', headerHeight + 'px');
        const rect = background.getBoundingClientRect();
        expect(rect.top).toBe(headerHeight);
        expect(rect.bottom).toBe(innerHeight);
        expect(rect.width).toBe(innerWidth);
      };
      checkBackground(40);
      await vi.waitFor(() => {
        const panel = getComputedStyle(workspace, '::before');
        expect(workspace.getBoundingClientRect().left).toBeGreaterThan(0);
        expect(panel.width).toBe('912px');
        expect(panel.borderInlineStartWidth).toBe('1px');
        expect(panel.borderInlineEndWidth).toBe('1px');
        const rect = column.getBoundingClientRect();
        expect(rect.width).toBe(912);
        expect(rect.left).toBeCloseTo(504, 0);
        expect(workspace.getBoundingClientRect().left + parseFloat(panel.marginInlineStart)).toBeCloseTo(rect.left, 0);
      });
      await page.viewport(720, 800);
      checkBackground(36);
      await vi.waitFor(() => {
        expect(getComputedStyle(workspace, '::before').borderInlineWidth).toBe('0px');
        expect(column.getBoundingClientRect().width).toBeLessThanOrEqual(720);
        expect(column.scrollWidth).toBeLessThanOrEqual(column.clientWidth);
      });
    } finally {
      await page.viewport(...original);
    }
  });

  it('shows compact settings links in independently collapsible groups', async ({onTestFinished}) => {
    if (typeof ResizeObserver !== 'undefined' && innerWidth < 1024) {
      const {page} = await import('vitest/browser');
      const original = [innerWidth, innerHeight] as const;
      onTestFinished(async () => { await page.viewport(...original); });
      await page.viewport(1280, 800);
    }
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const {fixture, component} = setup(true);
    await fixture.whenStable();
    const nav: HTMLElement = fixture.nativeElement.querySelector('nav[aria-label="Settings sections"]');
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map(link => link.textContent.trim())).toEqual(component.sections.map(section => section.label));
    expect(links.every(link => link.dataset['size'] === 'default')).toBe(true);
    const headings = Array.from(nav.querySelectorAll('button'));
    const expanded = () => headings.map(button => button.getAttribute('aria-expanded'));
    expect(expanded()).toEqual(['true', 'true']);
    headings[0].click();
    await fixture.whenStable();
    expect(expanded()).toEqual(['false', 'true']);
    headings[0].click();
    await fixture.whenStable();
    expect(expanded()).toEqual(['true', 'true']);
  });

  it('previews the content backdrop on the settings sidebar before saving', async ({onTestFinished}) => {
    // The mobile sidebar is a closed sheet and has no desktop surface to inspect.
    if (typeof ResizeObserver !== 'undefined' && innerWidth < 1024) {
      const {page} = await import('vitest/browser');
      const original = [innerWidth, innerHeight] as const;
      onTestFinished(async () => { await page.viewport(...original); });
      await page.viewport(1280, 800);
    }
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('theme');
    test.component.backgroundPreviewUrl.set('blob:preview');
    for (const backdrop of ['#ff000080', 'linear-gradient(red, blue)', 'none']) {
      test.component.form.controls.contentBackground.setValue(backdrop);
      await test.fixture.whenStable();
      const root: HTMLElement = test.fixture.nativeElement;
      const content = root.querySelector<HTMLElement>('.settings-page')!.style.getPropertyValue('--settings-content-backdrop');
      const expected = document.createElement('div');
      expected.style.background = content;
      expect(content).toBe(backdrop);
      expect(!!root.querySelector('#content-blur')).toBe(backdrop !== 'none');
      expect(root.querySelector('.settings-page--blur-backdrop') !== null).toBe(backdrop !== 'none');
      expect(root.querySelector('[data-slot="sidebar-inner"]')!.className.includes('backdrop-blur')).toBe(backdrop !== 'none');
      expect(root.querySelector<HTMLElement>('[data-slot="sidebar-inner"]')!.style.background).toBe(expected.style.background);
    }
    expect(test.update).not.toHaveBeenCalled();
    test.component.form.controls.contentBackground.setValue('#ff000080');
    await test.fixture.whenStable();
    const root: HTMLElement = test.fixture.nativeElement;
    const thumb = root.querySelector<HTMLElement>('#content-blur [role="slider"]')!;
    expect(thumb.getAttribute('aria-valuenow')).toBe('24');
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true}));
    await test.fixture.whenStable();
    expect(root.querySelector('.settings-page--blur-backdrop')).toBeNull();
    expect(root.querySelector<HTMLElement>('.settings-page')!.style.getPropertyValue('--content-blur')).toBe('0px');
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
    await test.fixture.whenStable();
    expect(root.querySelector<HTMLElement>('hlm-sidebar')!.style.getPropertyValue('--content-blur')).toBe('1px');
    root.querySelector<HTMLButtonElement>('.settings-save')!.click();
    await vi.waitFor(() => expect(test.update).toHaveBeenCalledWith({
      profileTheme: expect.objectContaining({contentBlurPx: 1, contentBackground: '#ff000080'}),
    }));
  });

  it('saves a story ring angle with the default colors', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.form.controls.storyRingAngle.setValue(0);
    await test.component.save();
    expect(test.update).toHaveBeenCalledWith({
      profileTheme: expect.objectContaining({storyRing: expect.objectContaining({angle: 0})}),
    });
  });

  it.runIf(typeof ResizeObserver !== 'undefined')('previews, resets and saves the active story ring around the avatar', async ({onTestFinished}) => {
    if (typeof ResizeObserver !== 'undefined' && innerWidth < 1024) {
      const {page} = await import('vitest/browser');
      const original = [innerWidth, innerHeight] as const;
      onTestFinished(async () => { await page.viewport(...original); });
      await page.viewport(1280, 800);
    }
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    await test.fixture.whenStable();
    const root: HTMLElement = test.fixture.nativeElement;
    const ring = root.querySelector<HTMLElement>('.story-ring-preview')!;
    expect(getComputedStyle(ring, '::before').maskImage).toContain('90.625%');
    test.component.avatarPreviewUrl.set('data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=');
    await test.fixture.whenStable();
    expect(ring.querySelector('.avatar-editor__preview img')).toBeTruthy();
    const gradient = () => getComputedStyle(ring, '::before').backgroundImage;
    const initial = gradient();
    const change = (side: string, value: string) => {
      const input = root.querySelector<HTMLInputElement>('#story-ring-' + side)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    change('start', '#112233');
    change('angle', '135');
    await test.fixture.whenStable();
    expect(gradient()).toContain('135deg');
    const angle = root.querySelector<HTMLInputElement>('#story-ring-angle')!;
    const description = root.querySelector('.story-ring-settings p')!;
    expect(description.getBoundingClientRect().top).toBeGreaterThan(angle.getBoundingClientRect().bottom);
    expect(gradient()).toContain('rgb(17, 34, 51)');
    root.querySelector<HTMLButtonElement>('.story-ring-settings button')!.click();
    await test.fixture.whenStable();
    expect(gradient()).toBe(initial);
    expect(angle.value).toBe('40');
    change('start', '#112233');
    change('end', '#445566');
    change('angle', '72');
    await test.fixture.whenStable();
    expect(gradient()).toContain('rgb(68, 85, 102)');
    root.querySelector<HTMLButtonElement>('.settings-save')!.click();
    await vi.waitFor(() => expect(test.update).toHaveBeenCalledWith({
      profileTheme: expect.objectContaining({storyRing: {start: '#112233', end: '#445566', angle: 72}}),
    }));
  });

  it('saves a profile theme even when the privacy settings service cannot write', async ({onTestFinished}) => {
    if (typeof ResizeObserver !== 'undefined' && innerWidth < 1024) {
      const {page} = await import('vitest/browser');
      const original = [innerWidth, innerHeight] as const;
      onTestFinished(async () => { await page.viewport(...original); });
      await page.viewport(1280, 800);
    }
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const test = setup(true);
    const privacy = vi.mocked(TestBed.inject(UserSettingsService).updateOwnUserSettings);
    privacy.mockRejectedValue(new Error('Privacy settings unavailable'));
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('theme');
    await test.fixture.whenStable();
    const root: HTMLElement = test.fixture.nativeElement;
    const accent = root.querySelector<HTMLInputElement>('#accent-color')!;
    accent.value = '#000000';
    accent.dispatchEvent(new Event('input'));
    const textColor = root.querySelector<HTMLInputElement>('#control-text-color')!;
    textColor.value = '#ffd966';
    textColor.dispatchEvent(new Event('input'));
    root.querySelector<HTMLButtonElement>('.settings-save')!.click();
    await vi.waitFor(() => expect(test.update).toHaveBeenCalledWith({
      profileTheme: expect.objectContaining({accentColor: '#000000', controlTextColor: '#ffd966'}),
    }));
    expect(privacy).not.toHaveBeenCalled();
    expect(test.component.saveSuccess()).toBe(true);
  });

  it('shows Stories below Posts and saves the selected audience independently', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('privacy');
    await test.fixture.whenStable();
    const page: HTMLElement = test.fixture.nativeElement;
    const headings = Array.from(page.querySelectorAll('.permission-copy h3'), item => item.textContent?.trim());
    expect(headings[headings.indexOf('Posts') + 1]).toBe('Stories');
    const options = page.querySelectorAll<HTMLButtonElement>('[aria-labelledby="stories-permission-label"] button');
    expect(Array.from(options, option => option.textContent?.trim())).toEqual(['Anyone', 'Followers', 'Nobody']);
    expect(test.component.form.controls.storiesPermission.value).toBe('anyone');
    options[1].click();
    await test.fixture.whenStable();
    await test.component.save();
    expect(TestBed.inject(UserSettingsService).updateOwnUserSettings).toHaveBeenCalledWith(
      {storiesPermission:'followers'});
    expect(test.component.form.controls.postsPermission.value).toBe('anyone');
  });

  it('every profile, name, theme and privacy search result resolves to a mounted control', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    for (const result of SETTINGS_SEARCH.filter(result => ['profile','name-style','theme','privacy'].includes(result.tab))) {
      test.component.activeTab.set(result.tab);
      await test.fixture.whenStable();
      expect(test.fixture.nativeElement.querySelector(result.selector), result.label).not.toBeNull();
    }
    const page: HTMLElement = test.fixture.nativeElement;
    const previews = page.querySelector('#notification-previews')!;
    expect(page.querySelector('#post-view-counts-public')!.compareDocumentPosition(previews) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(previews.compareDocumentPosition(page.querySelector('#blocked-users-heading')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('locks individual effect settings without freezing their siblings', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    const form = test.component.form;
    form.patchValue({outlineEnabled:true, outlineColor:'#ff0000', outlineWidth:3,
      glowEnabled:true, glowOffsetX:2, glowOffsetY:1});
    await test.fixture.whenStable();
    const root = test.fixture.nativeElement as HTMLElement;
    const lock = (name: string) => root.querySelector<HTMLButtonElement>(`[aria-label="Lock ${name} during randomization"]`)!;
    const roll = root.querySelector<HTMLButtonElement>('[aria-label="Randomize style"]')!;
    lock('outline color').click();
    lock('glow horizontal offset').click();
    await test.fixture.whenStable();
    expect(form.pristine).toBe(true);
    expect(lock('outline').getAttribute('aria-pressed')).toBe('mixed');
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      roll.click();
      await test.fixture.whenStable();
      expect(form.getRawValue()).toMatchObject({outlineEnabled:true, outlineColor:'#ff0000',
        glowEnabled:true, glowOffsetX:2, glowOffsetY:6});
      expect(form.controls.outlineWidth.value).not.toBe(3);
      lock('outline').click();
      await test.fixture.whenStable();
      expect(lock('outline width').disabled).toBe(true);
      const width = form.controls.outlineWidth.value;
      random.mockReturnValue(0);
      roll.click();
      await test.fixture.whenStable();
      expect(form.controls.outlineWidth.value).toBe(width);
      lock('outline').click();
      await test.fixture.whenStable();
      expect(lock('outline color').getAttribute('aria-pressed')).toBe('true');
      roll.click();
      await test.fixture.whenStable();
      expect(form.getRawValue()).toMatchObject({outlineColor:'#ff0000', outlineWidth:1, glowOffsetX:2, glowOffsetY:-6});
      form.controls.outlineEnabled.setValue(false);
      await test.fixture.whenStable();
      roll.click();
      await test.fixture.whenStable();
      expect(form.controls.outlineEnabled.value).toBe(false);
      form.controls.outlineEnabled.setValue(true);
      await test.fixture.whenStable();
      lock('outline color').click();
      await test.fixture.whenStable();
      roll.click();
      await test.fixture.whenStable();
      expect(form.controls.outlineColor.value).toBe('#ffffff');
      for (const name of ['font', 'fill', 'letter spacing', 'outline color', 'outline width',
        'outline horizontal offset', 'outline vertical offset', 'glow color', 'glow size',
        'glow intensity', 'glow vertical offset']) lock(name).click();
      await test.fixture.whenStable();
      expect(roll.disabled).toBe(true);
      lock('glow size').click();
      await test.fixture.whenStable();
      expect(roll.disabled).toBe(false);
    } finally { random.mockRestore(); }
  });

  it('locks individual gradient layers through rolls and reordering', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    const form = test.component.form;
    form.controls.displayNameFill.setValue('gradient');
    const pinned = gradientLayerForm({...defaultNameGradient(), angle: 17, animationSpeed: 7});
    form.controls.gradientLayers.push(pinned);
    const original = pinned.getRawValue();
    await test.fixture.whenStable();
    const root = test.fixture.nativeElement as HTMLElement;
    const button = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    const click = async (name: string) => {
      button(name).click();
      await test.fixture.whenStable();
    };
    await click('Lock layer 2 during randomization');
    expect(form.pristine).toBe(true);
    expect(root.querySelectorAll('details.gradient-layer[open]')).toHaveLength(2);
    expect(button('Lock fill type during randomization').disabled).toBe(true);
    await click('Layer 2 preview visibility');
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.55);
    try {
      await click('Randomize style');
      expect(form.controls.displayNameFill.value).toBe('gradient');
      expect(form.controls.gradientLayers.length).toBe(2);
      expect(form.controls.gradientLayers.at(1)).toBe(pinned);
      expect(form.controls.gradientLayers.at(0).controls.angle.value).not.toBe(90);
      await click('Move layer 2 up');
      expect(button('Lock layer 1 during randomization').getAttribute('aria-pressed')).toBe('true');
      const previous = form.controls.gradientLayers.at(1).getRawValue();
      random.mockReturnValue(0);
      await click('Randomize style');
      expect(form.controls.gradientLayers.at(0)).toBe(pinned);
      expect(pinned.getRawValue()).toEqual(original);
      expect(form.controls.gradientLayers.at(1).getRawValue()).not.toEqual(previous);
      expect(test.component.hiddenNameGradientLayers().has(pinned)).toBe(true);
      await click('Lock fill during randomization');
      expect(button('Lock layer 1 during randomization').disabled).toBe(true);
      await click('Lock fill during randomization');
      await click('Remove layer 1');
      await click('Randomize style');
      expect(form.controls.displayNameFill.value).toBe('default');
    } finally { random.mockRestore(); }
  });

  it('locks the fill type while rolling new gradients or solid colors', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    await test.fixture.whenStable();
    const root = test.fixture.nativeElement as HTMLElement;
    const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const choose = async (type: string) => {
      root.querySelector<HTMLButtonElement>(`[aria-label="Name fill"] button[value="${type}"]`)!.click();
      await test.fixture.whenStable();
      expect(test.component.form.controls.displayNameFill.value).toBe(type);
    };
    const roll = button('Randomize style');
    const typeLock = button('Lock fill type during randomization');
    const fillLock = button('Lock fill during randomization');
    const controls = test.component.form.controls;
    await choose('gradient');
    typeLock.click();
    await test.fixture.whenStable();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.55);
    try {
      roll.click();
      await test.fixture.whenStable();
      expect(controls.displayNameFill.value).toBe('gradient');
      const first = controls.gradientLayers.getRawValue();
      random.mockReturnValue(0.25);
      roll.click();
      await test.fixture.whenStable();
      expect(controls.displayNameFill.value).toBe('gradient');
      expect(controls.gradientLayers.getRawValue()).not.toEqual(first);
      expect(root.querySelector('app-gradient-editor')).toBeTruthy();
      fillLock.click();
      await test.fixture.whenStable();
      expect(typeLock.disabled).toBe(true);
      const frozen = controls.gradientLayers;
      roll.click();
      await test.fixture.whenStable();
      expect(controls.gradientLayers).toBe(frozen);
      fillLock.click();
      await test.fixture.whenStable();
      expect(typeLock.getAttribute('aria-pressed')).toBe('true');
      await choose('solid');
      random.mockReturnValue(0);
      roll.click();
      await test.fixture.whenStable();
      expect(controls.displayNameFill.value).toBe('solid');
      expect(controls.colorStop1.value).toBe('#ffffff');
      typeLock.click();
      await test.fixture.whenStable();
      roll.click();
      await test.fixture.whenStable();
      expect(controls.displayNameFill.value).toBe('default');
      typeLock.click();
      for (const feature of ['font', 'glow', 'outline', 'letter spacing']) {
        button(`Lock ${feature} during randomization`).click();
      }
      await test.fixture.whenStable();
      expect(roll.disabled).toBe(true);
      await choose('gradient');
      expect(roll.disabled).toBe(false);
    } finally { random.mockRestore(); }
  });

  it('keeps a locked gradient through repeated rolls and lets other features change', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    const form = test.component.form;
    form.patchValue({displayNameFill: 'gradient', nameFont: 'lobster', letterSpacing: 3});
    const layers = form.controls.gradientLayers;
    layers.push(gradientLayerForm({...defaultNameGradient(), angle: 17}));
    await test.fixture.whenStable();
    const root = test.fixture.nativeElement as HTMLElement;
    const lock = (feature: string) => root.querySelector<HTMLButtonElement>(`[aria-label="Lock ${feature} during randomization"]`)!;
    const roll = root.querySelector<HTMLButtonElement>('[aria-label="Randomize style"]')!;
    root.querySelector<HTMLButtonElement>('[aria-label="Layer 1 preview visibility"]')!.click();
    lock('fill').click();
    await test.fixture.whenStable();
    expect(lock('fill').getAttribute('aria-pressed')).toBe('true');
    expect(form.pristine).toBe(true);
    const angle = root.querySelector<HTMLInputElement>('#gradient-angle-1')!;
    angle.value = '42';
    angle.dispatchEvent(new Event('input', {bubbles:true}));
    await test.fixture.whenStable();
    const original = layers.getRawValue();
    expect(original[1].angle).toBe(42);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      roll.click();
      await test.fixture.whenStable();
      expect(form.controls.nameFont.value).toBe('default');
      expect(form.controls.letterSpacing.value).toBe(-2);
      random.mockReturnValue(0.99);
      roll.click();
      await test.fixture.whenStable();
      expect(form.controls.displayNameFill.value).toBe('gradient');
      expect(form.controls.gradientLayers).toBe(layers);
      expect(layers.getRawValue()).toEqual(original);
      expect(test.component.hiddenNameGradientLayers().has(layers.at(0))).toBe(true);
      for (const feature of ['font', 'glow', 'outline', 'letter spacing']) lock(feature).click();
      await test.fixture.whenStable();
      expect(roll.disabled).toBe(true);
      lock('fill').click();
      await test.fixture.whenStable();
      random.mockReturnValue(0);
      roll.click();
      await test.fixture.whenStable();
      expect(form.getRawValue()).toMatchObject({displayNameFill:'default', nameFont:'caesar-dressing',
        glowEnabled:false, outlineEnabled:false, letterSpacing:6});
      expect(test.update).not.toHaveBeenCalled();
    } finally { random.mockRestore(); }
  });

  it('randomizes through the icon, previews default-fill effects, and saves only on request', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    test.component.form.controls.nameFont.setValue('press-start-2p');
    await test.fixture.whenStable();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const button = test.fixture.nativeElement.querySelector('[aria-label="Randomize style"]') as HTMLButtonElement;
      expect(button).not.toBeNull();
      button.click();
      await test.fixture.whenStable();
      expect(test.component.form.controls.displayNameFill.value).toBe('default');
      expect(test.component.form.dirty).toBe(true);
      expect(test.component.form.controls.nameFont.value).toBe('default');
      expect(test.fixture.nativeElement.querySelector('input[name="nameFont"]:checked').closest('label').textContent.trim()).toBe('Default');
      expect(test.component.previewDisplayNameStyleLayers()?.container['filter']).toContain('drop-shadow');
      expect(test.component.previewDisplayNameStyleLayers()?.outline).not.toBeNull();
      expect(test.update).not.toHaveBeenCalled();
      expect(test.fixture.nativeElement.querySelector('#glow-radius')).not.toBeNull();
      await test.component.save();
      expect(test.component.saveSuccess()).toBe(true);
      expect(test.update).toHaveBeenCalledWith(expect.objectContaining({displayNameStyle: expect.objectContaining({
        effect: 'solid', colorStop1: 'var(--foreground)', letterSpacing: -2, glowRadius: 2, outlineWidth: 1,
      })}));
      random.mockReturnValue(0.999999);
      button.click();
      await test.fixture.whenStable();
      expect(test.component.form.controls.nameFont.value).toBe('caesar-dressing');
      expect(test.fixture.nativeElement.querySelector('input[name="nameFont"]:checked').closest('label').textContent.trim()).toBe('Ancient');
      expect(test.component.previewDisplayNameStyleLayers()?.container['font-family']).toContain('Pulchra Caesar Dressing');
    } finally { random.mockRestore(); }
  });

  it('hides layers in both previews but saves every layer unchanged', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    test.component.form.controls.displayNameFill.setValue('gradient');
    const layers = test.component.form.controls.gradientLayers;
    layers.push(gradientLayerForm({...defaultNameGradient(), angle: 17}));
    test.component.form.markAsPristine();
    const original = layers.getRawValue();
    await test.fixture.whenStable();
    const root = test.fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[aria-label="Layer 1 preview visibility"]')!.click();
    await test.fixture.whenStable();
    const preview = test.component.previewDisplayNameStyleLayers()!.fill['background-image'];
    expect(preview).toContain('17deg');
    expect(preview).not.toContain('90deg');
    expect(test.component.form.pristine).toBe(true);
    root.querySelector<HTMLButtonElement>('[aria-label="Layer 2 preview visibility"]')!.click();
    await test.fixture.whenStable();
    expect(test.component.previewDisplayNameStyleLayers()!.fill['background-image']).toBe('none');
    const editor = test.fixture.debugElement.query(By.directive(GradientEditorComponent)).componentInstance as GradientEditorComponent;
    expect(editor.preview()['background-image']).toBe('none');
    await test.component.save();
    expect(test.component.saveSuccess()).toBe(true);
    expect(test.update).toHaveBeenCalledWith(expect.objectContaining({displayNameStyle: expect.objectContaining({layers: original})}));
  });

  it.each([
    ['permanent-marker', 'Scribble'], ['unifrakturcook', 'Gothic'], ['press-start-2p', 'Arcade'],
    ['cherry-bomb-one', 'Bubble'], ['noto-sans-mono', 'Terminal'], ['lobster', 'Cursive'],
    ['neuropol', 'Future'], ['electroharmonix', 'Manga'], ['caesar-dressing', 'Ancient'],
  ] as const)('previews, saves and reloads the %s font with default fill', async (font, label) => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    await test.fixture.whenStable();
    const tile = Array.from(test.fixture.nativeElement.querySelectorAll('.name-font-tile') as NodeListOf<HTMLLabelElement>)
      .find(element => element.textContent?.trim() === label)!;
    const radio = tile.querySelector('input')!;
    radio.click();
    await test.fixture.whenStable();
    expect(radio.checked).toBe(true);
    expect(test.component.form.dirty).toBe(true);

    expect(test.component.previewDisplayNameStyleLayers()!.container['font-family']).toContain('var(--font-sans)');
    expect(test.fixture.nativeElement.querySelectorAll('.name-font-tile')).toHaveLength(10);
    await test.component.save();
    expect(test.component.saveSuccess()).toBe(true);
    expect(test.update).toHaveBeenCalledWith(expect.objectContaining({displayNameStyle: expect.objectContaining({font})}));
    test.component.importedStyle.set({valid: true, style: test.update.mock.lastCall![0].displayNameStyle, error: ''});
    test.component.form.controls.nameFont.setValue('default');
    test.component.importNameStyle();
    expect(test.component.form.controls.nameFont.value).toBe(font);
  });

  it.each([false, true, undefined])('loads the saved presence preference: %s', async presenceVisible => {
    const test = setup();
    await test.fixture.whenStable();
    test.reads[0].resolve({...profile('Alice Example'), presenceVisible});
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    expect(test.component.form.controls.presenceVisible.value).toBe(presenceVisible !== false);
  });

  it.each([false, true])('loads layer speed from the legacy animation state: %s', async animated => {
    const test = setup();
    await test.fixture.whenStable();
    test.reads[0].resolve({...profile('Alice Example'), displayNameStyle: {
      effect: 'gradient', type: 'horizontal', animated, animationSpeed: 7,
      colorStop1: '#eeaeca', colorStop2: '#94bbe9', letterSpacing: 0,
    }});
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    expect(test.component.form.controls.gradientLayers.at(0).controls.animationSpeed.value).toBe(animated ? 7 : 0);
  });

  it('loads explicit speeds and inherits the shared speed only for older layers', async () => {
    const test = setup();
    await test.fixture.whenStable();
    test.reads[0].resolve({...profile('Alice Example'), displayNameStyle: {
      effect: 'gradient', type: 'horizontal', animated: true, animationSpeed: 7,
      colorStop1: '#eeaeca', colorStop2: '#94bbe9', letterSpacing: 0,
      layers: [defaultNameGradient(), ...[10, 2, 0].map(animationSpeed => ({...defaultNameGradient(), animationSpeed}))],
    }});
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    expect(test.component.form.controls.gradientLayers.getRawValue().map(layer => layer.animationSpeed)).toEqual([7, 10, 2, 0]);
  });

  it('renders a linked error below each invalid name color and clears it after correction', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    test.component.form.patchValue({displayNameFill: 'gradient', glowEnabled: true, outlineEnabled: true});
    await test.fixture.whenStable();
    const root = test.fixture.nativeElement as HTMLElement;
    for (const id of ['gradient-color-0-0', 'gradient-color-0-1', 'gradient-color-0-2', 'glow-color', 'outline-color']) {
      if (id.startsWith('gradient-color-')) {
        root.querySelector<HTMLElement>(`#${id.replace('color', 'handle')}`)!.click();
        await test.fixture.whenStable();
      }
      const input = root.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = 'not a color';
      input.dispatchEvent(new Event('input', {bubbles: true}));
      await test.fixture.whenStable();
      const error = root.querySelector<HTMLElement>(`#${id}-error`)!;
      expect(error?.textContent).toContain('Enter a valid color');
      expect(error.hidden).toBe(false);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(error.id);
      input.value = 'hsl(120 100% 50%)';
      input.dispatchEvent(new Event('input', {bubbles: true}));
      await test.fixture.whenStable();
      expect(root.querySelector(`#${id}-error`)).toBeNull();
      expect(input.getAttribute('aria-invalid')).not.toBe('true');
      expect(input.parentElement?.querySelector<HTMLInputElement>('input[type="color"]')?.value).toBe('#00ff00');
    }
  });

  it('offers positioned gradient stops and an angle in the real settings template', async () => {
    const test = setup(true);
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    test.component.activeTab.set('name-style');
    test.component.form.controls.displayNameFill.setValue('gradient');
    await test.fixture.whenStable();
    const root = test.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('#gradient-angle-0')).not.toBeNull();
    expect(root.querySelector('#gradient-speed-0')?.getAttribute('min')).toBe('-10');
    root.querySelector<HTMLElement>('#gradient-handle-0-1')!.click();
    await test.fixture.whenStable();
    expect(root.querySelector('#gradient-position-0-1')).not.toBeNull();
    const editor = test.fixture.debugElement.query(By.directive(GradientEditorComponent)).componentInstance as GradientEditorComponent;
    for (let i = 0; i < 12; i++) editor.addStop(0);
    expect(test.component.form.controls.gradientLayers.at(0).controls.stops.length).toBe(10);
    editor.addLayer();
    const layers = test.component.form.controls.gradientLayers;
    layers.at(0).controls.angle.setValue(17);
    layers.at(0).controls.stops.at(1).controls.position.setValue(57);
    editor.moveLayer(1, -1);
    expect(layers.at(1).controls.angle.value).toBe(17);
    editor.moveLayer(0, 1);
    await test.fixture.whenStable();
    expect(test.component.previewDisplayNameStyleLayers()?.fill['background-image']).toContain('17deg');
    expect(layers.valid).toBe(true);
    layers.at(0).controls.stops.at(0).controls.position.setValue(101);
    expect(test.component.form.invalid).toBe(true);
    test.component.form.controls.displayNameFill.setValue('solid');
    expect(test.component.form.valid).toBe(true);
  });

  it('keeps defaults hidden when an obsolete load finishes and populates the restored session', async () => {
    const test = setup();
    await test.fixture.whenStable();
    expect(test.reads).toHaveLength(1);
    test.session.set('restored:2');
    await test.fixture.whenStable();
    expect(test.reads).toHaveLength(2);
    test.reads[0].resolve(profile('Obsolete profile'));
    await test.fixture.whenStable();
    expect(test.component.loading()).toBe(true);
    await test.component.save();
    expect(test.update).not.toHaveBeenCalled();
    test.reads[1].resolve(profile('Alice Example'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    await test.fixture.whenStable();
    expect(test.component.loading()).toBe(false);
    expect(test.component.form.controls.displayName.value).toBe('Alice Example');
    expect(test.component.form.controls.avatarBackgroundColor.value).toBe('#9333ea');
    expect(test.component.previewInitials()).toBe('AE');
    test.component.form.controls.displayName.setValue('Unsaved name');
    test.user.set(profile('Remote refresh'));
    await test.fixture.whenStable();
    expect(test.component.form.controls.displayName.value).toBe('Unsaved name');
    expect(test.reads).toHaveLength(2);
  });

  it('does not let a late old response overwrite a populated current-session form', async () => {
    const test = setup();
    await test.fixture.whenStable();
    test.session.set('restored:2');
    await test.fixture.whenStable();
    test.reads[1].resolve(profile('Current profile'));
    await vi.waitFor(() => expect(test.component.loading()).toBe(false));
    await test.fixture.whenStable();
    test.reads[0].resolve(profile('Old profile'));
    await test.fixture.whenStable();
    expect(test.component.form.controls.displayName.value).toBe('Current profile');
    expect(test.component.loading()).toBe(false);
    expect(test.component.loadError()).toBeNull();
  });

  it('shows a load error instead of saving empty defaults when the current load fails', async () => {
    const test = setup();
    await test.fixture.whenStable();
    test.reads[0].reject(new Error('Profile unavailable'));
    await vi.waitFor(() => expect(test.component.loadError()).toBe('Profile unavailable'));
    await test.fixture.whenStable();
    expect(test.component.loadError()).toBe('Profile unavailable');
    expect(test.component.loading()).toBe(false);
    await test.component.save();
    expect(test.update).not.toHaveBeenCalled();
  });
});
