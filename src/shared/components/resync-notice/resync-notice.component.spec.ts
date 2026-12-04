import {TestBed} from '@angular/core/testing';
import {ResyncNotice} from '@shared/components/resync-notice/resync-notice.component';

describe('ResyncNotice', () => {
  it('emits explicit re-query intent and describes why it is needed', async () => {
    const fixture = TestBed.createComponent(ResyncNotice);
    const emitted = vi.fn();
    fixture.componentInstance.requery.subscribe(emitted);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector('button')?.click();
    expect(emitted).toHaveBeenCalledOnce();
    expect(root.textContent).toContain('no longer authoritative');
  });
});
