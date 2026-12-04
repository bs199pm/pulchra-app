import {TestBed} from '@angular/core/testing';
import {TablePaginationComponent} from './table-pagination.component';

describe('Table range pagination', () => {
  it('navigates partial pages and clamps after filtering or removal', async () => {
    const fixture = TestBed.createComponent(TablePaginationComponent);
    fixture.componentRef.setInput('total', 59);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const previous = root.querySelector<HTMLButtonElement>('[aria-label="Previous page"]')!;
    const next = root.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!;
    expect(root.textContent).toContain('1–25 of 59');
    expect(previous.disabled).toBe(true);
    next.click(); await fixture.whenStable();
    expect(fixture.componentInstance.startIndex()).toBe(25);
    expect(root.textContent).toContain('26–50 of 59');
    next.click(); await fixture.whenStable();
    expect(root.textContent).toContain('51–59 of 59');
    expect(next.disabled).toBe(true);
    previous.click(); await fixture.whenStable();
    expect(root.textContent).toContain('26–50 of 59');
    fixture.componentRef.setInput('total', 1); await fixture.whenStable();
    expect(root.textContent).toContain('1–1 of 1');
    expect(previous.disabled).toBe(true);
    fixture.componentRef.setInput('total', 0); await fixture.whenStable();
    expect(root.textContent).toContain('0–0 of 0');
    expect(next.disabled).toBe(true);
  });
});
