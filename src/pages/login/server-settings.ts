import {serverConfigurationLink} from '@core/utils/server-configuration-link';
import {AppNotificationService} from '@core/services/app-notification.service';
import {serverControls} from '@core/runtime/server-controls.mjs';
import {ServerStatuses, ServerStatusIcon} from './server-status';
import {Location, NgTemplateOutlet} from '@angular/common';
import {Router} from '@angular/router';
import {ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, output, signal, WritableSignal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideArrowLeft, lucideCheck, lucideChevronRight, lucideCopy, lucideEye, lucideEyeOff, lucideLoaderCircle, lucidePlus, lucideRefreshCw, lucideTrash2} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import type {ServerCheck, ServerEntry, ServerHistory} from '@core/interfaces/desktop';

@Component({
  selector: 'server-settings-page',
  imports: [ServerStatusIcon, NgIcon, NgTemplateOutlet, HlmButtonImports, HlmDialogImports, HlmDropdownMenuImports, HlmInputImports, HlmTooltipImports],
  providers: [provideIcons({lucideCopy,lucideChevronRight,lucideArrowLeft,lucideCheck,lucideEye,lucideEyeOff,lucideLoaderCircle,lucidePlus,lucideRefreshCw,lucideTrash2})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main>
      <header>
        <button hlmBtn type="button" variant="ghost" size="icon" aria-label="Back" hlmTooltip="Back"
          (click)="back.emit()" [disabled]="busy()"><ng-icon name="lucideArrowLeft" aria-hidden="true" /></button>
        <h1>Server configuration</h1>
        <div class="actions">
          <button hlmBtn type="button" variant="ghost" size="icon" [attr.aria-label]="refreshLabel()" [hlmTooltip]="refreshLabel()"
            (click)="refresh()" [disabled]="refreshState() !== 'idle' || !entries().length">
            @switch (refreshState()) {
              @case ('refreshing') { <ng-icon name="lucideLoaderCircle" class="motion-safe:animate-spin" aria-hidden="true" /> }
              @case ('done') { <ng-icon name="lucideCheck" aria-hidden="true" /> }
              @default { <ng-icon name="lucideRefreshCw" aria-hidden="true" /> }
            }
          </button>
          <button hlmBtn type="button" size="icon" aria-label="Add server" hlmTooltip="Add server"
            (click)="edit(null)" [disabled]="busy()"><ng-icon name="lucidePlus" aria-hidden="true" /></button>
        </div>
      </header>
      <hlm-dialog [state]="editorOpen() ? 'open' : 'closed'" [disableClose]="busy()"
        (stateChanged)="editorOpen.set($event === 'open')" autoFocus="#server-nickname">
        <hlm-dialog-content *hlmDialogPortal class="sm:max-w-md max-h-[90dvh] overflow-y-auto" [showCloseButton]="!busy()">
          <hlm-dialog-header><h2 hlmDialogTitle>{{ editing() ? 'Edit server' : 'Add server' }}</h2></hlm-dialog-header>
          <form (input)="saveError.set('')" (submit)="$event.preventDefault(); change('save', address(), nickname())">
            <label>Nickname<input hlmInput id="server-nickname" #nameInput required maxlength="80" placeholder="My server" [value]="nickname()" (input)="nickname.set(nameInput.value)" /></label>
            <div>
              <label for="server-address">Primary server URL</label>
              <div class="address-field">
                @if (editing()) {
                  <server-status-icon [status]="routeChecks()[address()]" />
                }
                <input hlmInput id="server-address" #urlInput [type]="showAddress() ? 'url' : 'password'" required autocomplete="off" spellcheck="false"
                  placeholder="https://server.example.org" [readOnly]="!!editing()" [value]="address()" (input)="address.set(urlInput.value)" />
                <button hlmBtn type="button" variant="ghost" size="icon-sm" [attr.aria-label]="showAddress() ? 'Hide server URL' : 'Show server URL'"
                  (click)="showAddress.set(!showAddress())"><ng-icon [name]="showAddress() ? 'lucideEyeOff' : 'lucideEye'" /></button>
              </div>
            </div>
            @for (mirror of mirrors(); track mirror; let i = $index) {
              <div>
                <label [for]="'server-mirror-' + i">Mirror URL {{ i + 1 }}</label>
                <div class="address-field mirror-field">
                  @if (editing()?.mirrors?.includes(mirror.url)) {
                    <server-status-icon [status]="routeChecks()[mirror.url]" />
                  }
                  <input hlmInput [id]="'server-mirror-' + i" #mirrorInput [type]="mirror.visible ? 'url' : 'password'"
                    autocomplete="off" spellcheck="false" placeholder="https://mirror.example.org" [value]="mirror.url"
                    (input)="mirror.url = mirrorInput.value" required />
                  <button hlmBtn type="button" variant="ghost" size="icon-sm" [attr.aria-label]="(mirror.visible ? 'Hide' : 'Show') + ' mirror URL ' + (i+1)"
                    (click)="mirror.visible = !mirror.visible"><ng-icon [name]="mirror.visible ? 'lucideEyeOff' : 'lucideEye'" /></button>
                  <button hlmBtn type="button" variant="destructive" size="icon-sm" [attr.aria-label]="'Remove mirror ' + (i+1)"
                    (click)="removeMirror(i)"><ng-icon name="lucideTrash2" /></button>
                </div>
              </div>
            }
            <button hlmBtn type="button" variant="outline" size="sm" (click)="addMirror()" [disabled]="busy()">
              <ng-icon name="lucidePlus" />Add mirror
            </button>
            @if (editing(); as entry) {
              @let check = statuses.values()[entry.url];
              <div class="grid gap-2 border-t pt-3 text-sm">
                <div class="flex justify-between gap-2">Pulchra Server
                  <span class="text-muted-foreground">{{ !check ? 'Checking version?' : check.serverVersion ? 'Version ' + check.serverVersion : 'Version unavailable' }}</span>
                </div>
                <div>Trusted SHA-256 fingerprint</div>
                @if (fingerprint(); as hash) {
                  <button type="button" class="fingerprint" [hlmDropdownMenuTrigger]="options"
                    hlmTooltip="Fingerprint options" [disabled]="busy()">
                    <code>{{ formatHash(hash) }}</code>
                  </button>
                  <ng-template #options>
                    <div hlmDropdownMenu aria-label="Fingerprint options">
                      <button hlmDropdownMenuItem type="button" (click)="copyHash(hash)">Copy fingerprint</button>
                      <button hlmDropdownMenuItem type="button" variant="destructive" (click)="change('identity',entry.url)">Reset trust?</button>
                    </div>
                  </ng-template>
                }
                @if (hashStatus()) { <p role="status">{{ hashStatus() }}</p> }
              </div>
            }
            @if (saveError()) { <p role="alert">{{ saveError() }}</p> }
            <hlm-dialog-footer>
              <button hlmBtn type="button" variant="outline" (click)="editorOpen.set(false)" [disabled]="busy()">Cancel</button>
              <button hlmBtn type="submit" [disabled]="busy() || !address().trim() || !nickname().trim()">{{ editing() ? 'Save changes' : 'Add server' }}</button>
            </hlm-dialog-footer>
          </form>
        </hlm-dialog-content>
      </hlm-dialog>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <section>
        @for (entry of entries(); track entry.url) {
          @let connections = expanded()[entry.url];
          @let records = history()[entry.url];
          <article>
            <div class="flex flex-wrap items-center gap-1.5">
              @let check = statuses.values()[entry.url];
              <server-status-icon [status]="check" />
              <button type="button" class="cursor-pointer text-left underline-offset-4 hover:underline focus-visible:underline"
                aria-haspopup="dialog" hlmTooltip="Edit server" (click)="edit(entry)" [disabled]="busy()">
                <strong>{{ entry.nickname || 'Saved server' }}</strong>
              </button>
              @if (entry.mirrors?.length) {
                <button type="button" class="connection-toggle" [attr.aria-expanded]="!!connections"
                  (click)="toggleConnections(entry)">
                  {{ (entry.mirrors?.length ?? 0) + 1 }} connections
                  <ng-icon name="lucideChevronRight" aria-hidden="true" />
                </button>
              }
            </div>
            <div class="actions">
              @let copied = copiedServer() === entry.url;
              <button hlmBtn type="button" variant="outline" size="icon-sm" aria-label="Copy configuration"
                [class.copied]="copied" [hlmTooltip]="copied ? 'Copied!' : 'Copy configuration'"
                (click)="copyConfiguration(entry)" [disabled]="busy()">
                <span class="copy-icons" aria-hidden="true">
                  <ng-icon class="copy-original" name="lucideCopy" />
                  <ng-icon class="copy-check" name="lucideCheck" />
                </span>
                <span class="sr-only" role="status">{{ copied ? 'Server configuration copied.' : '' }}</span>
              </button>
              <button hlmBtn type="button" variant="destructive" size="icon" aria-label="Delete" hlmTooltip="Delete"
                (click)="removing.set(entry.url)" [disabled]="busy()"><ng-icon name="lucideTrash2" aria-hidden="true" /></button>
            </div>
            @if (connections) {
              <div class="connections">
                @for (connection of connections; track connection.url; let i = $index) {
                  <div class="connection">
                    <div class="flex items-center gap-1.5">
                      <server-status-icon [status]="connection.status()" />
                      <span>{{ i === 0 ? 'Primary' : 'Mirror ' + i }}</span>
                    </div>
                    <ng-container *ngTemplateOutlet="bars; context: {$implicit: records?.routes?.[connection.url]}" />
                  </div>
                }
              </div>
            } @else {
              <ng-container *ngTemplateOutlet="bars; context: {$implicit: records?.overall}" />
            }
            @if (removing() === entry.url) {
              <p>Remove this server from this device's list?</p>
              <div class="actions"><button hlmBtn variant="ghost" (click)="removing.set(null)">Cancel</button><button hlmBtn variant="destructive" (click)="change('delete',entry.url)" [disabled]="busy()">Remove server</button></div>
            }
          </article>
        } @empty { <p>No saved servers.</p> }
      </section>
      <ng-template #bars let-days>
        <div class="history-bars" role="group" aria-label="Connection history for the last 60 days">
          @for (date of dates(); track date.key) {
            @let status = days?.[date.key] ?? 'No data';
            <ng-template #details>
              <strong>{{ date.label }}</strong>
              <div>{{ status }}</div>
            </ng-template>
            <span [hlmTooltip]="details" [attr.data-status]="status" role="img"
              [attr.aria-label]="date.label + ', ' + status"></span>
          }
        </div>
      </ng-template>
    </main>`,
  styles: `
    :host {display:block;overflow:auto;flex:1;min-height:0}
    main {max-width:48rem;margin:auto;padding:clamp(1rem,4vw,3rem)}
    h1 {font-size:clamp(1.125rem,5.5vw,1.75rem);font-weight:650;margin:1rem 0;line-height:1.25}
    section {border-top:1px solid var(--border);padding:1.25rem 0}
    form {display:grid;gap:1rem;min-width:min(20rem, calc(100vw - 5rem))}
    label {display:block} input {width:100%;margin-top:.35rem}
    .address-field {position:relative} .address-field input {padding-right:2.5rem}
    .address-field server-status-icon {position:absolute;left:.65rem;bottom:1rem;transform:translateY(50%)}
    .address-field server-status-icon + input {padding-left:2.1rem}
    .address-field button {position:absolute;right:.2rem;bottom:.125rem}
    .fingerprint {background:var(--muted);border-radius:var(--radius);padding:.625rem;font-size:.8125rem;
      line-height:1.65;text-wrap:balance;text-align:left;cursor:pointer;user-select:text}
    .fingerprint:hover {background:var(--accent)}
    .copy-icons { display:grid; }
    .copy-icons ng-icon { grid-area:1 / 1; transition:opacity 160ms ease, transform 160ms ease; }
    .copy-check { opacity:0; transform:scale(.75); color:#fff; }
    .copied .copy-check { opacity:1; transform:scale(1); }
    .copied .copy-original { opacity:0; transform:scale(.75); }
    @media (prefers-reduced-motion:reduce) { .copy-icons ng-icon { transition:none; } }
    .mirror-field input {padding-right:4rem}
    .mirror-field button:first-of-type {right:2rem}
    p {color:var(--muted-foreground)} strong {overflow-wrap:anywhere}
    header,article,.actions {display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
    header {flex-wrap:nowrap}
    article {justify-content:space-between;padding:.85rem 0;border-bottom:1px solid var(--border)}
    .connection-toggle {display:inline-flex;align-items:center;gap:.2rem;padding:.2rem .35rem;font-size:.85rem;color:var(--muted-foreground);cursor:pointer;border-radius:.35rem}
    .connection-toggle:hover,.connection-toggle:focus-visible {color:var(--foreground)}
    .connection-toggle[aria-expanded=true] ng-icon {transform:rotate(90deg)}
    .connections {flex-basis:100%;min-width:0;margin-left:.45rem;border-left:1px solid var(--border);padding:.25rem 0 .25rem 1.1rem}
    .connection {display:grid;gap:.45rem;font-size:.9rem}
    .connection + .connection {margin-top:1.1rem}
    .history-bars {flex-basis:100%;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:clamp(2px,.3vw,3px);height:clamp(.75rem,2.5vw,1.125rem)}
    .history-bars span {background:var(--color-gray-600);border-radius:1px}
    .history-bars span:hover {outline:1px solid var(--foreground);outline-offset:1px}
    .history-bars [data-status="Operational"] {background:var(--success)}
    .history-bars [data-status="Connection issues"] {background:var(--warning)}
    .history-bars [data-status="Unreachable"] {background:var(--destructive)}
    article p {flex-basis:100%} [role=alert] {color:var(--destructive)}
  `
})
export class ServerSettingsPage implements OnInit {
  private readonly dateFormat = new Intl.DateTimeFormat('en-US', {month:'short',day:'numeric',year:'numeric'});
  readonly history = signal<ServerHistory>({});
  readonly dates = signal(this.historyDates());
  private historyDates(today = new Date()) {
    return Array.from({length:60}, (_,index) => {
      const date = new Date(today);
      date.setDate(today.getDate() + index - 59);
      const prefix = index === 59 ? 'Today · ' : index === 58 ? 'Yesterday · ' : '';
      return {key:date.toDateString(), label:prefix + this.dateFormat.format(date)};
    });
  }
  private async loadHistory() {
    const today = new Date();
    if (this.dates().at(-1)?.key !== today.toDateString()) this.dates.set(this.historyDates(today));
    const history = await this.desktop.serverHistory?.().catch(() => null);
    if (history) this.history.set(history);
  }
  constructor() {
    const timer = setInterval(() => void this.loadHistory(), 30000);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      clearTimeout(this.copyTimer);
    });
  }
  readonly back=output<void>();
  private readonly desktop=serverControls()!;
  readonly address=signal('');
  readonly mirrors=signal<{url:string;visible:boolean}[]>([]);
  addMirror(){
    this.mirrors.update(rows=>[...rows,{url:'',visible:false}]);
    requestAnimationFrame(()=>document.getElementById('server-mirror-'+(this.mirrors().length-1))?.focus());
  }
  removeMirror(index:number){
    this.saveError.set('');
    this.mirrors.update(rows=>rows.filter((_,i)=>i!==index));
  }
  readonly nickname=signal('');
  readonly showAddress=signal(false);
  readonly entries=signal<ServerEntry[]>([]);
  readonly expanded=signal<Partial<Record<string,{url:string;status:WritableSignal<ServerCheck|undefined>}[]>>>({});
  toggleConnections(entry:ServerEntry){
    if(this.expanded()[entry.url]){
      this.expanded.update(rows=>({...rows,[entry.url]:undefined}));
      return;
    }
    const connections=[entry.url,...(entry.mirrors ?? [])].map(url=>({url,status:signal<ServerCheck|undefined>(undefined)}));
    this.expanded.update(rows=>({...rows,[entry.url]:connections}));
    void this.refreshConnections(entry);
  }
  private async refreshConnections(entry:ServerEntry){
    await Promise.all((this.expanded()[entry.url] ?? []).map(async connection=>{
      connection.status.set(await this.readAddress(entry,connection.url));
    }));
  }
  readonly editorOpen=signal(false);
  readonly editing=signal<ServerEntry|null>(null);
  readonly removing=signal<string|null>(null);
  readonly statuses=inject(ServerStatuses);
  readonly routeChecks=signal<Partial<Record<string,ServerCheck>>>({});
  private checkGeneration=0;
  readonly busy=signal(false);
  readonly refreshState=signal<'idle'|'initial'|'refreshing'|'done'>('idle');
  readonly refreshLabel=()=>this.refreshState()==='refreshing' ? 'Refreshing status' :
    this.refreshState()==='done' ? 'Status refreshed' : 'Refresh status';
  readonly error=signal('');
  readonly saveError=signal('');
  readonly fingerprint=signal<string|null>(null);
  readonly hashStatus=signal('');
  formatHash(hash:string){
    return hash.toUpperCase().match(/.{4}/g)?.join(' ');
  }
  private readonly destroyRef = inject(DestroyRef);
  protected readonly copiedServer = signal<string | null>(null);
  private copyTimer?: ReturnType<typeof setTimeout>;
  private readonly notifications = inject(AppNotificationService);
  async copyConfiguration(entry: ServerEntry) {
    try {
      await navigator.clipboard.writeText(serverConfigurationLink(entry));
      if (this.destroyRef.destroyed) return;
      clearTimeout(this.copyTimer);
      this.copiedServer.set(entry.url);
      this.copyTimer = setTimeout(() => this.copiedServer.set(null), 1500);
    } catch {
      this.notifications.sendAppNotification({level: 'error', message: 'Could not copy the server configuration.'});
    }
  }

  async copyHash(hash:string){
    let status='Fingerprint copied.';
    try { await navigator.clipboard.writeText(hash); }
    catch { status='Could not copy. Select the fingerprint to copy it manually.'; }
    if(this.fingerprint()===hash)this.hashStatus.set(status);
  }
  private async loadFingerprint(url:string,generation:number){
    this.fingerprint.set(null);
    this.hashStatus.set('Checking fingerprint?');
    try {
      const hash=await this.desktop.serverFingerprint!(url);
      if(generation!==this.checkGeneration)return;
      this.fingerprint.set(hash);
      this.hashStatus.set(hash ? '' : 'No trusted fingerprint yet.');
    } catch {
      if(generation===this.checkGeneration)this.hashStatus.set('Fingerprint unavailable.');
    }
  }
  edit(entry:ServerEntry|null){
    this.editing.set(entry);
    const generation=++this.checkGeneration;
    this.routeChecks.set({});
    if(entry){
      void this.loadFingerprint(entry.url,generation);
      for(const url of [entry.url,...(entry.mirrors ?? [])]){
        void this.checkAddress(entry,url,generation);
      }
    }
    this.address.set(entry?.url ?? '');
    this.mirrors.set((entry?.mirrors ?? []).map(url=>({url,visible:false})));
    this.nickname.set(entry?.nickname ?? '');
    this.showAddress.set(false);
    this.removing.set(null);
    this.saveError.set('');
    this.editorOpen.set(true);
  }
  private async checkAddress(entry:ServerEntry,url:string,generation:number){
    const result=await this.readAddress(entry,url);
    if(generation===this.checkGeneration){
      this.routeChecks.update(values=>({...values,[url]:result}));
    }
  }
  private async readAddress(entry:ServerEntry,url:string){
    let result:ServerCheck;
    if(this.desktop.routeStatus){
      result=await this.desktop.routeStatus(entry.url,url).catch(()=>({status:'Unavailable'}));
    }else if(!entry.mirrors?.length){
      await this.statuses.check(url,true);
      result=this.statuses.values()[url] ?? {status:'Unavailable'};
    }else{
      result={status:'Restart the desktop app to check individual routes'};
    }
    return result;
  }
  async ngOnInit(){
    try { this.entries.set(await this.desktop.serverList!()); await this.refresh(false); }
    catch { this.error.set('Could not load saved servers.'); }
  }
  async refresh(force = true){
    if(this.refreshState()!=='idle')return;
    this.refreshState.set(force ? 'refreshing' : 'initial');
    try {
      const checks=this.entries().map(entry=>this.statuses.check(entry.url, force));
      for(const entry of this.entries())if(this.expanded()[entry.url])checks.push(this.refreshConnections(entry));
      checks.push(this.loadHistory());
      if(force)checks.push(new Promise(resolve=>setTimeout(resolve, 300)));
      await Promise.all(checks);
      if(force){
        this.refreshState.set('done');
        await new Promise(resolve=>setTimeout(resolve, 1200));
      }
    } finally { this.refreshState.set('idle'); }
  }
  async change(action:'save'|'delete'|'identity',url:string,nickname?:string){
    if(this.busy())return;
    this.busy.set(true);this.error.set('');
    try {
      const mirrors=action==='save' ? this.mirrors().map(row=>row.url.trim()) : undefined;
      if(mirrors?.length){
        const origins=[url,...mirrors].map(value=>new URL(value).origin);
        if(new Set(origins).size!==origins.length){
          this.saveError.set('Use a different URL for each server address.');
          return;
        }
      }
      const entries=await this.desktop.serverChange!(action,url,nickname,mirrors);
      if(entries){
        this.entries.set(entries);this.removing.set(null);
        const updated=entries.find(entry=>entry.url===url);
        if(this.expanded()[url]){
          this.expanded.update(rows=>({...rows,[url]:undefined}));
          if(updated?.mirrors?.length)this.toggleConnections(updated);
        }
        if(action==='identity')await this.loadFingerprint(url,this.checkGeneration);
        if(action==='save')this.editorOpen.set(false);
        if(action==='save')await Promise.all([this.statuses.check(new URL(url).origin, true),this.loadHistory()]);
      }
    } catch (error) {
      const mismatch=String(error).match(/Mirror \d+ failed server identity verification\./);
      if(action==='save')this.saveError.set(mismatch?.[0] ?? 'Could not save the server. Enter an HTTPS origin without a path.');
      else if(action==='identity')this.saveError.set('Could not verify server identity. Check that the primary address is reachable.');
      else this.error.set('Could not remove this server.');
    } finally {this.busy.set(false);}
  }
}

@Component({
  imports: [ServerSettingsPage],
  providers: [ServerStatuses],
  template: '<server-settings-page (back)="goBack()" />',
  styles: ':host { display: flex; height: 100%; min-height: 0; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServerConfigurationRoute {
  private readonly location = inject(Location);
  private readonly router = inject(Router);

  goBack(): void {
    const state = this.location.getState() as {fromAccountMenu?: boolean} | null;
    if (state?.fromAccountMenu) this.location.back();
    else void this.router.navigateByUrl('/community-hub', {replaceUrl: true});
  }
}
