import { Directive, input } from '@angular/core';
import type { UUIDv4 } from '@core/types/id.types';
import { profileWallpaper } from '@core/utils/profile-wallpaper';

@Directive({
  selector: '[pmProfileWallpaper]',
  host: { '[style.background-image]': 'image()' },
})
export class ProfileWallpaperDirective {
  readonly pmProfileWallpaper = input.required<UUIDv4>();
  readonly image = profileWallpaper(this.pmProfileWallpaper);
}
