import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Background} from '@shared/layout/background/background.component';

@Component({
  imports: [Background],
  template: '<app-background><p class="projected-content">Page content</p></app-background>',
})
class BackgroundTestHost {}

describe('Background', () => {
  it('projects page content over an image-free shared background', async () => {
    const fixture = TestBed.createComponent(BackgroundTestHost);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.background-container')).not.toBeNull();
    expect(root.querySelector('.projected-content')?.textContent).toBe('Page content');
    expect(root.querySelector('img')).toBeNull();
  });
});
