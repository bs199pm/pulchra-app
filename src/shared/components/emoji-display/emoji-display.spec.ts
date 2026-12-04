import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EmojiService} from '@core/services/emoji.service';
import {EmojiDisplayComponent} from './emoji-display';

describe('picker emoji loading placeholders', () => {
  it('keeps the shared skeleton until loaded, resets for recycled tiles, and handles failures', async () => {
    const url = signal('');
    const retainImage = vi.fn();
    TestBed.configureTestingModule({providers: [{provide: EmojiService, useValue: {
      getImageUrl: () => url(), retainImage,
    }}]});
    const fixture = TestBed.createComponent(EmojiDisplayComponent);
    fixture.componentRef.setInput('emojiIdentifier', ':community:');
    fixture.componentRef.setInput('loadingSkeleton', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('app-skeleton')).not.toBeNull();
    expect(root.querySelector('img')).toBeNull();

    url.set('blob:community');
    await fixture.whenStable();
    const img = root.querySelector('img')!;
    expect(img.classList.contains('emoji-image-loading')).toBe(true);
    expect(root.querySelector('app-skeleton')).not.toBeNull();
    img.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    expect(root.querySelector('app-skeleton')).toBeNull();
    expect(img.classList.contains('emoji-image-loading')).toBe(false);
    expect(retainImage).toHaveBeenCalledWith(img);

    fixture.componentRef.setInput('emojiIdentifier', 'new-emoji');
    url.set('/twemoji/svg/new.svg');
    await fixture.whenStable();
    expect(root.querySelector('app-skeleton')).not.toBeNull();
    root.querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('app-skeleton')).not.toBeNull();
    expect(root.querySelector('app-skeleton')!.classList.contains('skeleton--animated')).toBe(false);

    url.set('blob:retry');
    await fixture.whenStable();
    expect(root.querySelector('img')).not.toBeNull();
    expect(root.querySelector('app-skeleton')!.classList.contains('skeleton--animated')).toBe(true);
    fixture.destroy();
  });
});
