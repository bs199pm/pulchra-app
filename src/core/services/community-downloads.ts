import {Injectable, InjectionToken, computed, effect, inject, signal, untracked} from '@angular/core';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {centralHost} from '../runtime/central-host.mjs';
import type {HostResponse} from '@pulchra/standard-library';
export const DOWNLOAD_HOST = new InjectionToken<() => Pick<ReturnType<typeof centralHost>, 'file'>>('DOWNLOAD_HOST', {providedIn:'root',factory:()=>centralHost});
type Transfers=HostResponse<'POST /v1/files/transfers'>['items'];
export function downloadProgress(items:Transfers,connected:boolean):CommunityDownload[]{
 const groups=new Map<string,Transfers>();
 for(const item of items){
  if(item.receivedCiphertextBytes>item.totalCiphertextBytes||item.totalCiphertextBytes<=0)throw Error('Invalid transfer bytes');
  const scope=item.parentScopeId??item.scopeId,group=groups.get(scope)??[];group.push(item);groups.set(scope,group);
 }
 return [...groups].map(([community_id,files])=>({community_id,connected,records:{phase:'idle',completed:0,total:null},media:{phase:files.some(file=>file.state==='downloading')?'downloading':files.some(file=>file.state==='interrupted')?'waiting':'complete',completed:files.filter(file=>file.state==='complete').length,total:files.length}}));
}

export interface DownloadProgress {
  phase: 'idle' | 'discovering' | 'downloading' | 'waiting' | 'complete';
  completed: number;
  total: number | null;
}
export interface CommunityDownload {
  community_id: string; connected: boolean; records: DownloadProgress; media: DownloadProgress;
}
export interface DownloadView extends CommunityDownload {
  name: string; ready: boolean; waiting: boolean; percent: number | null;
}
export function validDownloads(value: unknown): value is CommunityDownload[] {
  const progress = (p: any): boolean => p &&
    ['idle', 'discovering', 'downloading', 'waiting', 'complete'].includes(p.phase) &&
    Number.isSafeInteger(p.completed) && p.completed >= 0 &&
    (p.total === null || Number.isSafeInteger(p.total) && p.total >= p.completed);
  return Array.isArray(value) && value.length <= 256 &&
    new Set(value.map(row => row?.community_id)).size === value.length &&
    value.every(row => /^scope_[a-z2-7]{51}[aq]$/.test(row?.community_id) && typeof row.connected === 'boolean' &&
      progress(row.records) && progress(row.media));
}
@Injectable({providedIn: 'root'})
export class CommunityDownloads {
  private readonly host = inject(DOWNLOAD_HOST);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly communityIDs = computed(() => this.prototype.communities().map(row => row.community_id).sort().join(','));
  readonly rows = signal<readonly DownloadView[]>([]);
  readonly progress = signal<readonly CommunityDownload[]>([]);
  readonly unavailable = signal(false);
  constructor() {
    effect(onCleanup => {
      const unlocked = this.ui.unlocked();
      const session = this.ui.unlockReceipt();
      this.communityIDs();
      untracked(() => { this.rows.set([]); this.progress.set([]); this.unavailable.set(false); });
      if (!unlocked) return;
      let disposed = false;
      let expiry: ReturnType<typeof setTimeout> | undefined;
      const controller=new AbortController();
      const observed = new Map<string, {mediaActive: boolean; completedAt: number; media: number}>();
      const current = () => !disposed && this.ui.unlocked() && this.ui.unlockReceipt() === session;
      const render = (response: CommunityDownload[]) => {
          clearTimeout(expiry);
          const communities = this.prototype.communities();
          this.progress.set(response.filter(row => communities.some(c => c.community_id === row.community_id)));
          const now = Date.now(), rows: DownloadView[] = [], present = new Set<string>();
          for (const row of response) {
            const community = communities.find(c => c.community_id === row.community_id);
            if (!community) continue;
            present.add(row.community_id);
            const ready = [row.records, row.media].every(
              progress => !['downloading', 'waiting'].includes(progress.phase));
            const active = row.connected && [row.records, row.media].some(
              progress => progress.phase === 'downloading');
            const previous = observed.get(row.community_id);
            // A small transfer can finish between notifications. Only count increases
            // observed in this session, never historical completion on startup.
            // Record updates are routine sync, not completed file downloads.
            const transferred = previous && row.media.completed > previous.media;
            const completedAt = ready && row.media.completed > 0
              ? previous?.mediaActive || transferred
                ? now : previous?.completedAt ?? 0 : 0;
            observed.set(row.community_id, {mediaActive: row.connected && row.media.phase === 'downloading',
              completedAt, media: row.media.completed});
            if (!active && ready && (!completedAt || now - completedAt >= 3000)) continue;
            const progress = ['downloading','waiting'].includes(row.media.phase) ? row.media : row.records;
            const waiting = !ready && (!row.connected || progress.phase === 'waiting');
            const percent = !ready && progress.total !== null && progress.total > 0
              ? Math.min(100, Math.floor(100 * progress.completed / progress.total)) : null;
            rows.push({...row, name: community.community_name, ready, waiting, percent});
          }
          for (const id of observed.keys()) if (!present.has(id)) observed.delete(id);
          this.rows.set(rows); this.unavailable.set(false);
          const remaining = rows.filter(row => row.ready).map(row => 3000 - (now - observed.get(row.community_id)!.completedAt));
          if (remaining.length) expiry = setTimeout(() => { if (current()) render(response); }, Math.max(1, Math.min(...remaining)));
      };
      untracked(()=>void (async()=>{
        try{
          if(!this.prototype.communities().length)return;
          for await(const items of this.host().file.watchTransfers({signal:controller.signal})){
            if(!current())break;
            const response=downloadProgress(items,this.prototype.node()?.phase==='authenticated');
            if(!validDownloads(response))throw Error('Invalid download progress');
            render(response);
          }
        }catch{if(current())this.unavailable.set(true);}
      })());
      onCleanup(() => {disposed=true;controller.abort();clearTimeout(expiry);});
    });
  }
}
