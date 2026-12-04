import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, untracked} from '@angular/core';
import {DOCUMENT} from '@angular/common';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {ChannelStorageClient} from '@core/services/channel-storage-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash, lucideChevronRight} from '@ng-icons/lucide';
import {storageSize} from './storage-size';
interface ChannelUsage {id:string;name:string;bytes:bigint}
@Component({selector:'app-community-top-channels',changeDetection:ChangeDetectionStrategy.OnPush,
  imports:[MediaDisplay,NgIcon],
  providers:[provideIcons({lucideHash, lucideChevronRight})],
  template:`
    @if (rows().length) {
      <details open>
        <summary><ng-icon class="section-chevron" name="lucideChevronRight" size="18px" aria-hidden="true" /><h3 id="top-channel-storage-heading">Top channels by storage</h3></summary>
        <ol>
          @for (row of rows(); track row.id) {
            <li>
              @let channel = channelMetadata().get('channel05_' + row.id);
              <div class="channel-label">
                <span class="channel-icon" aria-hidden="true">
                  @if (channel?.stillMediaID ?? channel?.mediaID; as icon) {
                    <media-display [mediaID]="icon" [channelID]="channel!.channelID" [animate]="!!channel?.stillMediaID"
                      [interactive]="false" [channelIcon]="true" alt="Channel icon" fallbackLabel="" />
                  } @else {
                    <ng-icon name="lucideHash" size="18px" />
                  }
                </span>
                <span class="channel-name">{{row.name}}</span>
              </div>
              <span class="usage">{{format(row.bytes)}}</span>
            </li>
          }
        </ol>
      </details>
    }
  `,
  styles:`:host{display:block;margin-top:1.5rem}summary{cursor:pointer;padding-block:.5rem;display:flex;align-items:center;gap:.5rem;list-style:none}summary::-webkit-details-marker{display:none}.section-chevron{flex:none;transition:transform 150ms ease}details[open]>summary .section-chevron{transform:rotate(90deg)}@media(prefers-reduced-motion:reduce){.section-chevron{transition:none}}summary:focus-visible{outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent);border-radius:.25rem}h3{display:inline;font-size:1rem;font-weight:600;margin:0}ol{list-style:none;padding:0;margin:0;max-width:48rem}li{display:flex;align-items:center;justify-content:space-between;gap:1.5rem;padding:.75rem 0;border-bottom:1px solid var(--border);font-size:.875rem}li:last-child{border-bottom:0}.channel-label{display:flex;align-items:center;gap:.5rem;min-width:0}.channel-icon{display:flex;align-items:center;justify-content:center;width:1.5rem;height:1.5rem;flex:none}.channel-icon media-display{min-height:0;border-radius:.25rem;overflow:hidden}.channel-name{overflow-wrap:anywhere;min-width:0}.usage{white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--muted-foreground)}`,
})
export class CommunityTopChannelsComponent {
  private readonly boards=inject(MessageBoardService);
  protected readonly channelMetadata=computed(()=>new Map(this.boards.boardChannels().map(channel=>[channel.channelID,channel])));
  private readonly context=inject(CommunityManagementContext);
  private readonly admin=inject(CommunityAdminClient);
  private readonly storage=inject(ChannelStorageClient);
  private readonly destroy=inject(DestroyRef);
  private readonly document=inject(DOCUMENT);
  readonly rows=signal<ChannelUsage[]>([]);
  readonly format=storageSize;
  private generation=0;
  private busy=false;
  constructor() {
    effect(() => {this.context.scope();untracked(() => {++this.generation;this.busy=false;this.rows.set([]);void this.refresh();});});
    const update=() => void this.refresh();
    const timer=setInterval(update,30000);
    const sub=this.context.resyncs.subscribe(update);
    this.document.addEventListener('visibilitychange',update);
    this.destroy.onDestroy(() => {clearInterval(timer);sub.unsubscribe();this.document.removeEventListener('visibilitychange',update);});
  }
  private async refresh():Promise<void> {
    const scope=this.context.scope(),generation=this.generation;
    if(!scope || this.busy || this.destroy.destroyed || this.document.visibilityState==='hidden') return;
    this.busy=true;
    const current=() => !this.destroy.destroyed && generation===this.generation && scope===this.context.scope();
    try {
      const channels=new Map<string,{id:string;name:string}>();
      let cursor:string|null=null;
      const cursors=new Set<string>();
      do {
        const page=await this.admin.access(scope.id,{kind:'list_scopes',scope_kind:'channel',cursor,limit:100});
        if(!current()) return;
        if(page.kind!=='scopes') {if(page.kind==='error' && page.code==='unauthorized') this.rows.set([]);return;}
        for(const row of page.rows) channels.set(row.id,row);
        cursor=page.next_cursor;
        if(cursor) {if(cursors.has(cursor)) return;cursors.add(cursor);}
      } while(cursor);
      const all=[...channels.values()],usage:ChannelUsage[]=[];
      // Enumerate before measuring: sampling can advance the host's storage revision.
      for(let start=0;start<all.length;start+=4) {
        const batch=all.slice(start,start+4);
        const values=await Promise.all(batch.map(row=>this.storage.read(scope.id,row.id)));
        if(!current()) return;
        if(values.some(value=>!value || value==='unauthorized')) {if(values.includes('unauthorized')) this.rows.set([]);return;}
        values.forEach((value,index)=>{if(value && value!=='unauthorized') usage.push({...batch[index],bytes:BigInt(value.total_bytes)});});
      }
      usage.sort((a,b)=>a.bytes===b.bytes?a.name.localeCompare(b.name)||a.id.localeCompare(b.id):a.bytes>b.bytes?-1:1);
      this.rows.set(usage.slice(0,5));
    } finally {if(current()) this.busy=false;}
  }
}
