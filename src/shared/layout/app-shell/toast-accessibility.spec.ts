import {TestBed} from '@angular/core/testing';
import {HlmToaster} from '@spartan-ng/helm/sonner';
import {AppNotificationService} from '@core/services/app-notification.service';
import axe from 'axe-core';

describe('shared toast accessibility', () => {
  it('announces notifications without invalid list roles and handles later toasts', async () => {
    const fixture = TestBed.createComponent(HlmToaster);
    const notificationsService = TestBed.inject(AppNotificationService);
    fixture.componentRef.setInput('duration', 60_000);
    await fixture.whenStable();
    try {
      for (const message of ['Saved', 'Another notification']) {
        notificationsService.sendAppNotification({level: 'success', message});
        await fixture.whenStable();
        await vi.waitFor(() => {
          const notifications = fixture.nativeElement.querySelectorAll('[data-sonner-toast]') as NodeListOf<HTMLElement>;
          expect(notifications.length).toBeGreaterThan(0);
          expect([...notifications].every(element => element.getAttribute('role') === 'listitem')).toBe(true);
          expect([...notifications].every(element => element.getAttribute('aria-live') === 'polite')).toBe(true);
        });
        expect((await axe.run(fixture.nativeElement)).violations).toEqual([]);
      }
    } finally {
      notificationsService.dismissAppNotification();
      fixture.destroy();
    }
  });
});
