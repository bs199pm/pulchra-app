import {prepareImageInput} from '@core/utils/image-input';
import {computed, Injectable, signal} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {CentralHostError,newRequestId} from '@pulchra/standard-library/browser';
import {soundbiteBase64, validSoundbiteId} from './soundbite-audio';

export interface CommunitySoundbite {id: string; name: string;}
export interface SoundbiteMedia {audio: Uint8Array<ArrayBuffer>; image: string;}
type Clip = Awaited<ReturnType<ReturnType<typeof centralHost>['soundbites']['read']>>['items'][number];

@Injectable({providedIn: 'root'})
export class CommunitySoundbiteService {
  private clips = new Map<string, Clip>();
  private context: string | null = null;
  private readonly scope = signal<string | null>(null);
  private generation = 0;
  readonly available = computed(() => this.scope() !== null);
  readonly entries = signal<readonly CommunitySoundbite[]>([]);
  readonly images = signal<ReadonlyMap<string, string>>(new Map());
  private readonly media = new Map<string, Promise<SoundbiteMedia>>();
  private refreshTask: Promise<void> | null = null;
  setScope(scope: string | null, context: string | null = scope): void {
    if (scope === this.scope() && context === this.context) return;
    this.context = context; this.clips.clear();
    this.generation++; this.scope.set(scope); this.entries.set([]); this.media.clear(); this.refreshTask = null;
    for (const url of this.images().values()) URL.revokeObjectURL(url);
    this.images.set(new Map());
  }
  scopeToken(): number { this.scope(); return this.generation; }
  private current(token: number): void {
    if (!this.available() || token !== this.generation) throw new Error('The community changed. Open soundbites again.');
  }
  refresh(): Promise<void> {
    if (this.refreshTask) return this.refreshTask;
    const task = this.load().finally(() => {if (this.refreshTask === task) this.refreshTask = null;});
    this.refreshTask = task; return task;
  }
  async refreshAfterChange(): Promise<void> {
    const token = this.generation;
    await this.refreshTask?.catch(() => undefined);
    if (token === this.generation && this.available()) await this.refresh();
  }
  private async load(): Promise<void> {
    const token = this.generation; this.current(token);
    let after = ''; const rows = new Map<string, Clip>(); const cursors = new Set<string>();
    do {
      const page = await centralHost().soundbites.read(this.scope()!, after);
      this.current(token);
      if (!Array.isArray(page.items) || page.items.length > 128 || !(page.next === null || typeof page.next === 'string')) throw new Error('Invalid soundbite catalog.');
      for (const row of page.items) {
        if (!validSoundbiteId(row.id) || typeof row.name !== 'string' || !/^[a-zA-Z0-9_]{1,32}$/u.test(row.name)) throw new Error('Invalid soundbite.');
        rows.set(row.id, row);
      }
      if (page.next === null) break;
      if (!page.items.length || cursors.has(page.next)) throw new Error('Invalid soundbite catalog cursor.');
      cursors.add(page.next); after = page.next;
    } while (true);
    const changed = (id: string) => {const old = this.clips.get(id), next = rows.get(id); return !next || old?.audioId !== next.audioId || old?.imageId !== next.imageId;};
    const stale = new Set([...this.clips.keys()].filter(changed));
    this.clips = rows;
    this.entries.set([...rows.values()].sort((a, b) => a.name.localeCompare(b.name)));
    for (const id of this.media.keys()) if (stale.has(id)) this.media.delete(id);
    for (const [id, url] of this.images()) if (stale.has(id)) {URL.revokeObjectURL(url); this.media.delete(id);}
    this.images.update(images => new Map([...images].filter(([id]) => !stale.has(id))));
  }
  async getMedia(id: string): Promise<SoundbiteMedia> {
    if (!validSoundbiteId(id)) throw new Error('Invalid soundbite.');
    let task = this.media.get(id);
    if (!task) {
      task = this.readMedia(id, this.generation).catch(error => {if (this.media.get(id) === task) this.media.delete(id); throw error;});
      this.media.set(id, task);
    }
    return task;
  }
  private async readMedia(id: string, token: number): Promise<SoundbiteMedia> {
    this.current(token);
    const clip = this.clips.get(id);
    if (!clip) throw new Error('This soundbite is no longer available.');
    const host = centralHost();
    const content = async (fileId: string, maximum: number) => {
      for (let i=0; i<70; i++) {
        this.current(token);
        if ((await host.file.download(fileId)).availableLocally) {
          this.current(token);
          const value = await host.file.content(fileId);
          this.current(token);
          if (value.contentBase64.length > Math.ceil(maximum/3)*4) throw new Error('Invalid soundbite media size.');
          return {bytes:Uint8Array.from(atob(value.contentBase64),c=>c.charCodeAt(0)), mime:value.mimeType};
        }
      }
      throw new CentralHostError('unavailable');
    };
    const audio = await content(clip.audioId,960044);
    const picture = clip.imageId ? await content(clip.imageId,2*1024*1024) : null;
    this.current(token);
    const now = this.clips.get(id);
    if (audio.mime !== 'audio/wav' || (picture && !['image/png','image/webp'].includes(picture.mime))
      || now?.audioId !== clip.audioId || now.imageId !== clip.imageId) throw new Error('Invalid soundbite media.');
    const image = picture ? URL.createObjectURL(new Blob([picture.bytes],{type:picture.mime})) : '';
    if (image) this.images.update(images => new Map(images).set(id, image));
    return {audio:audio.bytes,image};
  }
  async upload(name: string, audio: Uint8Array, image: File | null, token: number): Promise<void> {
    this.current(token);
    if (image) image = await prepareImageInput(image, 512);
    this.current(token);
    if (image && image.size > 2*1024*1024) throw new Error('Choose an image of at most 2 MB.');
    const host = centralHost(), scopeId = this.scope()!;
    const upload = async (id: string) => {
      for (let i=0; i<70; i++) {this.current(token); if ((await host.file.upload(id)).availableRemotely) return id;}
      throw new Error('Soundbite upload is still pending.');
    };
    const wav = await host.file.create({scopeId,requestId:newRequestId(),filename:name+'.wav',mimeType:'audio/wav',contentBase64:soundbiteBase64(audio)});
    const audioId = await upload(wav.fileId);
    let imageId: string | null = null;
    if (image) {
      const bytes = new Uint8Array(await image.arrayBuffer()); this.current(token);
      const asset = await host.asset.create({scopeId,requestId:newRequestId(),kind:'soundbite-image',contentBase64:soundbiteBase64(bytes),stillFrame:true});
      imageId = await upload(asset.fileId);
    }
    await this.change({kind:'put',soundbite:{id:'sb_'+newRequestId().slice(0,28),name,audioId,imageId}},token);
  }
  async rename(id: string, name: string, token: number): Promise<void> {
    const clip=this.clips.get(id);
    if (!clip) throw new Error('This soundbite is no longer available.');
    await this.change({kind:'put',soundbite:{...clip,name}},token);
  }
  remove(id: string, token: number): Promise<void> {return this.change({kind:'remove',soundbiteId:id},token);}
  private async change(change: Parameters<ReturnType<typeof centralHost>['soundbites']['change']>[0]['change'],token: number): Promise<void> {
    this.current(token);
    await centralHost().soundbites.change({requestId:newRequestId(),scopeId:this.scope()!,revision:0,change});
    this.current(token); await this.refreshTask; this.current(token); await this.refresh();
  }
}
