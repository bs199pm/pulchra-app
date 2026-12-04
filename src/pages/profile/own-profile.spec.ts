import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {describe, expect, it, vi} from 'vitest';
import {UserService} from '@core/services/user.service';
import {OwnProfileComponent} from './own-profile';

@Component({template: 'Current profile'})
class ProfileTarget {}

describe('Own profile session recovery', () => {
  it('follows the refreshed authorized profile after the initial read was superseded', async () => {
    const myUser = signal<{userID: string; username: string} | null>(null);
    const myUserLoading = signal(true);
    const myUserError = signal<string | null>(null);
    TestBed.configureTestingModule({providers: [
      provideRouter([{path: 'profile', component: OwnProfileComponent},
        {path: 'a/u/:id', component: ProfileTarget}]),
      {provide: UserService, useValue: {myUser, myUserLoading, myUserError,
        loadMyUser: vi.fn().mockResolvedValue(null)}},
    ]});
    const harness = await RouterTestingHarness.create('/profile');
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/profile');
    myUser.set({userID: 'b'.repeat(64), username: 'alice'});
    myUserLoading.set(false);
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/a/u/alice');
  });
});
