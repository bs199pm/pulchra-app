import {ChangeDetectionStrategy, Component, inject, input, resource} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash} from '@ng-icons/lucide';
import {COMMUNITY_CATALOG_HOST, readCatalogImage} from '@core/services/sdk-prototype-client';
import {ApiService} from '@core/services/api.service';

@Component({
  selector:'destination-channel-icon', imports:[NgIcon], providers:[provideIcons({lucideHash})],
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:`@if (image.value(); as url) { <img [src]="url" alt="" /> } @else { <ng-icon name="lucideHash" aria-hidden="true" /> }`,
  styles:[`:host { display:flex; align-items:center; justify-content:center; width:28px; height:28px; flex-shrink:0; } img { width:100%; height:100%; object-fit:cover; border-radius:6px; }`],
})
export class DestinationChannelIcon {
  readonly fileID=input<string | null>();
  private readonly host=inject(COMMUNITY_CATALOG_HOST);
  private readonly api=inject(ApiService);
  readonly image=resource({
    params: () => ({file:this.fileID(), session:this.api.sessionToken()}),
    loader: async ({params, abortSignal}) => {
      if (!params.file || !params.session) return null;
      try {
        const image=await readCatalogImage(this.host(), params.file, () => {
          abortSignal.throwIfAborted();
          if (params.session !== this.api.sessionToken()) throw Error('Session changed');
        });
        return image.kind === 'available' ? image.data_url : null;
      } catch {
        return null; // Keep the channel selectable with its default hash icon.
      }
    },
  });
}
