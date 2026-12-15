import { computed, effect, inject } from '@angular/core';
import { MediaService } from '@core/services/media.service';
import { reportError } from '@core/services/report-error';
import type { UUIDv4 } from '@core/types/id.types';

export function profileWallpaper(mediaID: () => UUIDv4 | undefined) {
  const media = inject(MediaService);
  const asset = computed(() => {
    const id = mediaID();
    return id ? media.getMediaAssetByID(id) : undefined;
  });

  effect(() => {
    const id = mediaID();
    if (id && !asset()) {
      void media.APILoadMediaAssetByID(id).catch(error => reportError(error, 'profile-wallpaper'));
    }
  });

  return computed(() => {
    const image = asset();
    const url = image?.mimeType.startsWith('image/') ? image.url : undefined;
    return url ? `url("${url.replaceAll('"', '\\"')}")` : undefined;
  });
}
