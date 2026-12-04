import {Component, input} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {HlmToaster} from '@spartan-ng/helm/sonner';
import {AppNotificationService} from './app-notification.service';

@Component({template: '<button (click)="activate()()">{{label()}}</button>'})
class CustomNotification {
  readonly label = input.required<string>();
  readonly activate = input.required<() => void>();
}

describe('app notification delivery', () => {
  beforeEach(() => vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined));
  afterEach(() => vi.restoreAllMocks());
  async function setup() {
    const fixture = TestBed.createComponent(HlmToaster);
    fixture.componentRef.setInput('position', 'top-center');
    fixture.componentRef.setInput('visibleToasts', 1);
    await fixture.whenStable();
    return {fixture, service: TestBed.inject(AppNotificationService)};
  }

  afterEach(() => TestBed.inject(AppNotificationService).dismissAppNotification());

  for (const level of ['success', 'error', 'info', 'warning'] as const) {
    it(`renders ${level} content and dismisses the returned notification ID`, async () => {
      const {fixture, service} = await setup();
      const id = service.sendAppNotification({level, message: `A ${level} notification`,
        description: 'More details', important: true, inApp: {duration: 60_000}});
      await fixture.whenStable();
      expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
      const find = () => fixture.nativeElement.querySelector(`[data-sonner-toast][data-type="${level}"]`) as HTMLElement | null;
      await vi.waitFor(() => {
        expect(find()?.textContent).toContain(`A ${level} notification`);
        expect(find()?.textContent).toContain('More details');
        expect(find()?.getAttribute('aria-live')).toBe('assertive');
      });
      service.dismissAppNotification(id);
      await vi.waitFor(() => expect(find()).toBeNull());
    });
  }

  it('defaults to info and respects the in-app duration', async () => {
    const {fixture, service} = await setup();
    service.sendAppNotification({message: 'Short notification', inApp: {duration: 100}});
    await fixture.whenStable();
    const find = () => fixture.nativeElement.querySelector('[data-type="info"]');
    await vi.waitFor(() => expect(find()?.textContent).toContain('Short notification'));
    await vi.waitFor(() => expect(find()).toBeNull());
  });

  it('renders custom inputs and keeps click actions and targeted dismissal working', async () => {
    const {fixture, service} = await setup();
    const activate = vi.fn(() => service.dismissAppNotification(id));
    const id = service.sendAppNotification({message: 'Incoming message', inApp: {
      duration: 5000, position: 'top-center',
      custom: {component: CustomNotification, inputs: {label: 'Open incoming message', activate}},
    }});
    await fixture.whenStable();
    const find = () => fixture.nativeElement.querySelector('button') as HTMLButtonElement | null;
    await vi.waitFor(() => expect(find()?.textContent).toBe('Open incoming message'));
    find()!.click();
    expect(activate).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(find()).toBeNull());
  });
});
