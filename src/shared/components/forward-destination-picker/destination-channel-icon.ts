import {ChangeDetectionStrategy, Component, effect, inject, input, signal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash} from '@ng-icons/lucide';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';
import {ApiService} from '@core/services/api.service';
import {createEmbedAssetReader} from '@core/interfaces/bot-embed-assets';
import {reportError} from '@core/services/report-error';

@Component({
  selector:'destination-channel-icon', imports:[NgIcon], providers:[provideIcons({lucideHash})],
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:`@if (url(); as image) { <img [src]="image" alt="" /> } @else { <ng-icon name="lucideHash" aria-hidden="true" /> }`,
  styles:[`:host { display:flex; align-items:center; justify-content:center; width:28px; height:28px; flex-shrink:0; } img { width:100%; height:100%; object-fit:cover; border-radius:6px; }`],
})
export class DestinationChannelIcon {
  readonly communityID=input.required<string>();
  readonly channelID=input.required<string>();
  readonly url=signal<string | null>(null);
  private readonly request=inject(SDK_REQUEST);
  private readonly api=inject(ApiService);
  constructor() {
    effect(cleanup=>{
      const communityId=this.communityID(), channel_id=this.channelID().split('/').at(-1)!.replace(/^channel05_/,''), session=this.api.sessionToken();
      let disposed=false, url:string | null=null;
      this.url.set(null);
      const reader=createEmbedAssetReader(request=>this.request('asset.get',request,{communityId}));
      void reader.load({kind:'channel_icon',channel_id}).then(image=>{
        if (!image || disposed || session!==this.api.sessionToken()) return;
        url=URL.createObjectURL(new Blob([new Uint8Array(image.bytes)],{type:'image/webp'}));
        this.url.set(url);
      }).catch(error=>reportError(error,'destination-channel-icon'));
      cleanup(()=>{disposed=true;if(url)URL.revokeObjectURL(url);});
    });
  }
}
