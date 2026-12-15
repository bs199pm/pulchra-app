import {IMAGE_INPUT_ACCEPT, needsImagePreparation} from '@core/utils/image-input';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {TablePaginationComponent} from '@shared/components/table-pagination.component';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlus, lucideUpload, lucideMusic, lucideImagePlus, lucideChevronRight} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunitySoundbiteService} from '@core/services/community-soundbite.service';
import {CallAudioPlaybackService} from '@core/services/call-audio-playback.service';
import {soundbiteWav} from '@core/services/soundbite-audio';
import {NativeFileDialogDirective} from '@shared/directives/native-file-dialog.directive';
import {NgTemplateOutlet} from '@angular/common';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';

@Component({
  selector: 'app-soundboard',
  host: {'[class.management-page]':'management()', '[class.collapsed]':'management() && collapsed()'},
  imports: [SkeletonLayout, TablePaginationComponent, GoogleIcon, HlmInputGroupImports, HlmTooltipImports, HlmButtonImports, HlmInputImports, HlmTableImports, NgIcon, NativeFileDialogDirective, NgTemplateOutlet, HlmDialogImports],
  providers: [provideIcons({lucidePlus, lucideUpload, lucideMusic, lucideImagePlus, lucideChevronRight})],
  templateUrl: './soundboard.component.html', styleUrls: ['./soundboard.component.css', '../styles/collapsible-tables.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SoundboardComponent {
  readonly imageAccept = IMAGE_INPUT_ACCEPT;
  protected readonly collapsed = signal(false);
  readonly management = input(false);
  readonly canManage = input(false);
  readonly play = output<string>();
  protected readonly catalog = inject(CommunitySoundbiteService);
  private readonly playback = inject(CallAudioPlaybackService);
  private readonly destroy = inject(DestroyRef);
  protected readonly search = signal('');
  protected readonly filtered = computed(() => this.catalog.entries().filter(entry => entry.name.toLowerCase().includes(this.search().trim().toLowerCase())));
  protected readonly adding = signal(false);
  protected readonly busy = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly name = signal('');
  protected readonly audio = signal<Uint8Array<ArrayBuffer> | null>(null);
  protected readonly audioName = signal('');
  protected readonly image = signal<File | null>(null);
  protected readonly editing = signal<string | null>(null);
  protected readonly removing = signal<string | null>(null);
  protected readonly validName = computed(() => /^[a-zA-Z0-9_]{1,32}$/u.test(this.name()));
  private token = 0;
  private loadSequence = 0;
  private retryTimer:ReturnType<typeof setTimeout>|undefined;
  private thumbnailRetry:ReturnType<typeof setTimeout>|undefined;
  private retryDelay=1000;
  private thumbnailDelay=1000;
  constructor() {
    effect(() => {
      this.catalog.scopeToken(); const available = this.catalog.available();
      untracked(() => {
        this.stopLoading();
        this.busy.set(false); this.cancel(); this.notice.set('');
        if (available) void this.load();
      });
    });
    effect(onCleanup => {
      const entries=this.catalog.entries(),token=this.catalog.scopeToken();
      clearTimeout(this.thumbnailRetry);this.thumbnailDelay=1000;
      onCleanup(()=>clearTimeout(this.thumbnailRetry));
      if (!this.catalog.available()) return;
      untracked(() => {void this.loadThumbnails(entries,token);});
    });
    this.destroy.onDestroy(() => this.stopLoading());
  }
  private stopLoading(): void {
    clearTimeout(this.retryTimer);clearTimeout(this.thumbnailRetry);
    this.retryDelay=1000;this.thumbnailDelay=1000;
    this.loadSequence++; this.loading.set(false);
  }
  private current(token: number): boolean {return !this.destroy.destroyed && token === this.catalog.scopeToken();}
  private transient(error:unknown):boolean {
    return error instanceof CentralHostError && (['transport','unavailable'].includes(error.code)
      || [429,502,503,504].includes(error.status ?? 0));
  }
  protected async load(): Promise<void> {
    clearTimeout(this.retryTimer);
    const sequence = ++this.loadSequence;
    const token = this.catalog.scopeToken();
    const current = () => this.current(token) && sequence === this.loadSequence;
    this.loading.set(true);
    try {
      await this.catalog.refresh();
      if (current()) {this.retryDelay=1000;this.loading.set(false);this.error.set('');}
    } catch(error) {
      if (!current()) return;
      this.loading.set(false);
      this.error.set('Soundbites are unavailable.');
      if(this.transient(error)){
        this.retryTimer=setTimeout(()=>{if(current())void this.load();},this.retryDelay);
        this.retryDelay=Math.min(this.retryDelay*2,30000);
      }
    }
  }
  private async loadThumbnails(entries:readonly {id:string}[],token:number):Promise<void> {
    clearTimeout(this.thumbnailRetry);
    const current=()=>this.current(token) && entries===this.catalog.entries();
    try {
      for(let offset=0;offset<entries.length && current();offset+=4) {
        await Promise.all(entries.slice(offset,offset+4).map(row=>this.catalog.getMedia(row.id)));
      }
      if(current()){this.thumbnailDelay=1000;this.error.set('');}
    }catch(error){
      if(!current())return;
      this.error.set('Some soundbite previews are unavailable.');
      if(this.transient(error)){
        this.thumbnailRetry=setTimeout(()=>{if(current())void this.loadThumbnails(entries,token);},this.thumbnailDelay);
        this.thumbnailDelay=Math.min(this.thumbnailDelay*2,30000);
      }
    }
  }
  protected openAdd(): void {this.cancel(); this.token = this.catalog.scopeToken(); this.adding.set(true);}
  protected cancel(): void {
    this.adding.set(false); this.editing.set(null); this.removing.set(null); this.name.set(''); this.audio.set(null); this.audioName.set(''); this.image.set(null); this.error.set('');
  }
  protected async selectAudio(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
    const token = this.token; this.busy.set(true); this.error.set(''); this.audio.set(null); this.audioName.set('');
    try {
      const audio = await soundbiteWav(file);
      if (!this.current(token)) return;
      this.audio.set(audio); this.audioName.set(file.name);
      if (!this.name()) this.name.set(file.name.replace(/\.[^.]+$/u, '').replace(/[^a-zA-Z0-9_]/gu, '_').slice(0, 32));
    } catch (error) {if (this.current(token)) this.error.set(error instanceof Error ? error.message : 'Could not read this audio file.');}
    finally {if (this.current(token)) this.busy.set(false);}
  }
  protected selectImage(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0] ?? null;
    if (file && !needsImagePreparation(file) && file.size > 2 * 1024 * 1024) {this.error.set('Choose an image of at most 2 MB.'); return;}
    this.image.set(file);
  }
  protected rename(id: string, name: string): void {this.cancel(); this.token = this.catalog.scopeToken(); this.editing.set(id); this.name.set(name);}
  protected async save(event: Event): Promise<void> {
    event.preventDefault(); if (this.busy() || !this.validName()) return;
    const token = this.token; this.busy.set(true); this.error.set('');
    try {
      if (this.editing()) await this.catalog.rename(this.editing()!, this.name(), token);
      else if (this.audio()) await this.catalog.upload(this.name(), this.audio()!, this.image(), token);
      else return;
      if (this.current(token)) {this.cancel(); this.notice.set('Soundbite saved.'); void this.load();}
    } catch (error) {if (this.current(token)) this.error.set(error instanceof Error ? error.message : 'Could not save this soundbite.');}
    finally {if (this.current(token)) this.busy.set(false);}
  }
  protected async remove(): Promise<void> {
    const id = this.removing(); if (!id || this.busy()) return;
    const token = this.catalog.scopeToken(); this.busy.set(true); this.error.set('');
    try {await this.catalog.remove(id, token); if (this.current(token)) {this.removing.set(null); this.notice.set('Soundbite removed.');}}
    catch (error) {if (this.current(token)) this.error.set(error instanceof Error ? error.message : 'Could not remove this soundbite.');}
    finally {if (this.current(token)) this.busy.set(false);}
  }
  protected async choose(id: string): Promise<void> {
    if (!this.management()) {this.play.emit(id); return;}
    const token = this.catalog.scopeToken(); this.playback.prepare();
    try {const media = await this.catalog.getMedia(id); await this.playback.playSoundbite(media.audio, () => this.current(token));}
    catch {if (this.current(token)) this.error.set('Could not preview this soundbite.');}
  }
  hasUnsavedChanges(): boolean {return this.adding() || this.editing() !== null;}
  isPending(): boolean {return this.busy();}
}
