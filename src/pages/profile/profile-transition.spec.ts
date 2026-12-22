import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {appConfig} from '@core/providers/app.config';

@Component({template: '<div class="profile-page">Test profile</div>'})
class ProfileFixture {}

@Component({template: '<div class="settings-page"><div data-slot="sidebar-container"><div data-slot="sidebar-inner" style="backdrop-filter:blur(12px)">Settings</div></div>Edit profile</div>'})
class SettingsFixture {}

it.runIf(typeof document.startViewTransition === 'function')('crossfades profile routes and slides only the settings sidebar both ways', async () => {
  TestBed.configureTestingModule({providers: appConfig.providers});
  const router = TestBed.inject(Router);
  router.resetConfig([
    {path:'a/u/:username/settings', component: SettingsFixture},
    {path:'a/u/:userID', component: ProfileFixture},
  ]);
  const harness = await RouterTestingHarness.create('/a/u/alice');
  const start = vi.spyOn(document, 'startViewTransition');
  try {
    for (const entering of [true, false]) {
      await harness.navigateByUrl(entering ? '/a/u/alice/settings' : '/a/u/alice');
      const transition = start.mock.results.at(-1)?.value as ViewTransition;
      expect(transition).toBeDefined();
      await transition.ready;
      const group = getComputedStyle(document.documentElement, '::view-transition-group(profile-sidebar)');
      expect(group.backdropFilter).toBe('blur(12px)');
      const animations = document.getAnimations().filter((a): a is CSSAnimation => a instanceof CSSAnimation);
      const names = animations.map(a => a.animationName);
      expect(names).toContain(entering ? 'profile-sidebar-in' : 'profile-sidebar-out');
      expect(names).toContain('profile-content-in');
      expect(names).toContain('profile-content-out');
      await transition.finished;
    }
  } finally {
    start.mockRestore();
  }
});
