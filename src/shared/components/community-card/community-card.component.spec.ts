import {TestBed} from '@angular/core/testing';
import axe from 'axe-core';
import {CommunityCard} from './community-card.component';

describe('CommunityCard', () => {
  it('keeps the compact sidebar identity accessible and updates when the community changes', async () => {
    const fixture = TestBed.createComponent(CommunityCard);
    fixture.componentRef.setInput('communityName', 'Garden Club');
    fixture.componentRef.setInput('compact', true);
    fixture.componentRef.setInput('headingLevel', 2);
    fixture.componentRef.setInput('presenceCounts', [
      {status: 'online', count: 12}, {status: 'away', count: 2},
      {status: 'busy', count: 1}, {status: 'offline', count: 8},
    ]);
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('article')?.getAttribute('aria-label')).toBe('Current community: Garden Club');
    expect(root.querySelector('.community-card__details')).toBeNull();
    expect(root.querySelector('.community-card__avatar')?.textContent?.trim()).toBe('G');
    expect(Array.from(root.querySelectorAll('.community-card__status'), item => item.getAttribute('aria-label')))
      .toEqual(['12 online members', '2 away members', '1 busy member', '8 offline members']);
    expect(root.querySelector('.community-card__status[title]')).toBeNull();
    expect((await axe.run(root)).violations).toEqual([]);

    fixture.componentRef.setInput('communityName', 'Friends');
    fixture.componentRef.setInput('presenceCounts', [{status: 'online', count: 1}]);
    await fixture.whenStable();
    expect(root.querySelector('h2')?.textContent).toBe('Friends');
    expect(root.querySelector('.community-card__avatar')?.textContent?.trim()).toBe('F');
    expect(root.textContent).not.toContain('Garden Club');
    expect(root.querySelectorAll('.community-card__status')).toHaveLength(1);
    expect(root.querySelector('.community-card__status')?.getAttribute('aria-label')).toBe('1 online member');
  });

  it('renders the community identity, banner, icon, and description', async () => {
    const fixture = TestBed.createComponent(CommunityCard);
    fixture.componentRef.setInput('communityName', 'Garden Club');
    fixture.componentRef.setInput('description', 'Plants and neighbors');
    fixture.componentRef.setInput('avatarUrl', 'data:image/avif;base64,YXZhdGFy');
    fixture.componentRef.setInput('bannerUrl', 'data:image/avif;base64,YmFubmVy');
    fixture.componentRef.setInput('memberCount', 12);
    fixture.componentRef.setInput('createdAtUnixMs', Date.UTC(2026, 8, 1));
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    const images = root.querySelectorAll('img');
    expect(root.textContent).toContain('Garden Club');
    expect(root.textContent).toContain('Plants and neighbors');
    expect(root.textContent).toContain('12 members');
    expect(root.textContent).toContain('Sep 2026');
    expect(root.querySelector('[title="Created Sep 2026"] google-icon')?.textContent).toContain('calendar_month');
    expect(images).toHaveLength(2);
    expect(images[0]?.getAttribute('src')).toContain('YmFubmVy');
    expect(images[1]?.getAttribute('src')).toContain('YXZhdGFy');
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('uses an initial and neutral description when images and copy are absent', async () => {
    const fixture = TestBed.createComponent(CommunityCard);
    fixture.componentRef.setInput('communityName', 'Friends');
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain('F');
    expect(fixture.nativeElement.textContent).toContain('No description yet.');
    expect(fixture.nativeElement.textContent).not.toContain('1970');
    expect(fixture.nativeElement.querySelector('[title^="Created "]')).toBeNull();
  });

  it('reports which preview image could not be displayed', async () => {
    const fixture = TestBed.createComponent(CommunityCard);
    fixture.componentRef.setInput('communityName', 'Friends');
    fixture.componentRef.setInput('avatarUrl', 'data:image/webp;base64,YXZhdGFy');
    await fixture.whenStable();
    const failures: Array<'avatar' | 'banner'> = [];
    fixture.componentInstance.imageLoadError.subscribe((kind) => failures.push(kind));

    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLImageElement>('.community-card__avatar img')
      ?.dispatchEvent(new Event('error'));

    expect(failures).toEqual(['avatar']);
  });
});
