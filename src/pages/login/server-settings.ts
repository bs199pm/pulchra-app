import {ServerStatuses, ServerStatusIcon} from './server-status';
import {Location} from '@angular/common';
import {Router} from '@angular/router';
﻿import {ChangeDetectionStrategy, Component, inject, OnInit, output, signal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideArrowLeft, lucideCheck, lucideEye, lucideEyeOff, lucideLoaderCircle, lucidePencil, lucidePlus, lucideRefreshCw, lucideTrash2} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import type {ServerEntry} from '@core/interfaces/desktop';

@Component({
  selector: 'server-settings-page',
  imports: [ServerStatusIcon, NgIcon, HlmButtonImports, HlmDialogImports, HlmInputImports, HlmTooltipImports],
  providers: [provideIcons({lucideArrowLeft,lucideCheck,lucideEye,lucideEyeOff,lucideLoaderCircle,lucidePencil,lucidePlus,lucideRefreshCw,lucideTrash2})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main>
      <button hlmBtn variant="ghost" type="button" (click)="back.emit()" [disabled]="busy()"><ng-icon name="lucideArrowLeft" />Back</button>
      <header>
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
        (stateChanged)="editorOpen.set($event === 'open')" [autoFocus]="editing() ? '#server-nickname' : '#server-address'">
        <hlm-dialog-content *hlmDialogPortal class="sm:max-w-md" [showCloseButton]="!busy()">
          <hlm-dialog-header><h2 hlmDialogTitle>{{ editing() ? 'Edit server' : 'Add server' }}</h2></hlm-dialog-header>
          <form (submit)="$event.preventDefault(); change('save', address(), nickname())">
            <div>
              <label for="server-address">Server URL</label>
              <div class="address-field">
                <input hlmInput id="server-address" #urlInput [type]="showAddress() ? 'url' : 'password'" required autocomplete="off" spellcheck="false"
                  placeholder="https://server.example.org" [readOnly]="!!editing()" [value]="address()" (input)="address.set(urlInput.value)" />
                <button hlmBtn type="button" variant="ghost" size="icon-sm" [attr.aria-label]="showAddress() ? 'Hide server URL' : 'Show server URL'"
                  (click)="showAddress.set(!showAddress())"><ng-icon [name]="showAddress() ? 'lucideEyeOff' : 'lucideEye'" /></button>
              </div>
            </div>
            <label>Nickname<input hlmInput id="server-nickname" #nameInput required maxlength="80" placeholder="My server" [value]="nickname()" (input)="nickname.set(nameInput.value)" /></label>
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
          <article>
            <div><div class="flex items-center gap-1.5"><server-status-icon [status]="statuses.values()[entry.url]" /><strong>{{ entry.nickname || 'Saved server' }}</strong>
              <button hlmBtn type="button" variant="ghost" size="icon-xs" [attr.aria-label]="revealed() === entry.url ? 'Hide server URL' : 'Show server URL'"
                (click)="revealed.set(revealed() === entry.url ? null : entry.url)"><ng-icon [name]="revealed() === entry.url ? 'lucideEyeOff' : 'lucideEye'" /></button></div>
              @if (revealed() === entry.url) { <small>{{ entry.url }}</small> }
            </div>
            <div class="actions">
              <button hlmBtn type="button" variant="ghost" size="icon" aria-label="Edit" hlmTooltip="Edit"
                (click)="edit(entry)" [disabled]="busy()"><ng-icon name="lucidePencil" aria-hidden="true" /></button>
              <button hlmBtn type="button" variant="destructive" size="icon" aria-label="Delete" hlmTooltip="Delete"
                (click)="removing.set(entry.url)" [disabled]="busy()"><ng-icon name="lucideTrash2" aria-hidden="true" /></button>
            </div>
            @if (removing() === entry.url) {
              <p>Remove this server from this device's list?</p>
              <div class="actions"><button hlmBtn variant="ghost" (click)="removing.set(null)">Cancel</button><button hlmBtn variant="destructive" (click)="change('delete',entry.url)" [disabled]="busy()">Remove server</button></div>
            }
          </article>
        } @empty { <p>No saved servers.</p> }
      </section>
    </main>`,
  styles: `
    :host {display:block;overflow:auto;flex:1;min-height:0}
    main {max-width:48rem;margin:auto;padding:clamp(1rem,4vw,3rem)}
    h1 {font-size:1.75rem;font-weight:650;margin:1rem 0}
    section {border-top:1px solid var(--border);padding:1.25rem 0}
    form {display:grid;gap:1rem}
    label,small {display:block} input {width:100%;margin-top:.35rem}
    .address-field {position:relative} .address-field input {padding-right:2.5rem}
    .address-field button {position:absolute;right:.2rem;bottom:.125rem}
    small,p {color:var(--muted-foreground)} strong,small {overflow-wrap:anywhere}
    header,article,.actions {display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
    article {justify-content:space-between;padding:.85rem 0;border-bottom:1px solid var(--border)}
    article p {flex-basis:100%} [role=alert] {color:var(--destructive)}
  `
})
export class ServerSettingsPage implements OnInit {
  readonly back=output<void>();
  private readonly desktop=window.pulchraDesktop!;
  readonly address=signal('');
  readonly nickname=signal('');
  readonly showAddress=signal(false);
  readonly revealed=signal<string|null>(null);
  readonly entries=signal<ServerEntry[]>([]);
  readonly editorOpen=signal(false);
  readonly editing=signal<ServerEntry|null>(null);
  readonly removing=signal<string|null>(null);
  readonly statuses=inject(ServerStatuses);
  readonly busy=signal(false);
  readonly refreshState=signal<'idle'|'initial'|'refreshing'|'done'>('idle');
  readonly refreshLabel=()=>this.refreshState()==='refreshing' ? 'Refreshing status' :
    this.refreshState()==='done' ? 'Status refreshed' : 'Refresh status';
  readonly error=signal('');
  readonly saveError=signal('');
  edit(entry:ServerEntry|null){
    this.editing.set(entry);
    this.address.set(entry?.url ?? '');
    this.nickname.set(entry?.nickname ?? '');
    this.showAddress.set(false);
    this.revealed.set(null);
    this.removing.set(null);
    this.saveError.set('');
    this.editorOpen.set(true);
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
      if(force)checks.push(new Promise(resolve=>setTimeout(resolve, 300)));
      await Promise.all(checks);
      if(force){
        this.refreshState.set('done');
        await new Promise(resolve=>setTimeout(resolve, 1200));
      }
    } finally { this.refreshState.set('idle'); }
  }
  async change(action:'save'|'delete',url:string,nickname?:string){
    if(this.busy())return;
    this.busy.set(true);this.error.set('');
    try {
      const entries=await this.desktop.serverChange!(action,url,nickname);
      if(entries){
        this.entries.set(entries);this.removing.set(null);this.revealed.set(null);
        if(action==='save')this.editorOpen.set(false);
        if(action==='save')await this.statuses.check(new URL(url).origin, true);
      }
    } catch {
      if(action==='save')this.saveError.set('Could not save the server. Enter an HTTPS origin without a path.');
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
