import {ChannelHeader} from '../channel-header/channel-header.component';
import {HlmTabsImports} from '@spartan-ng/helm/tabs';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash, lucidePanelLeft} from '@ng-icons/lucide';
import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {NgTemplateOutlet} from '@angular/common';
import {Skeleton} from './skeleton';

@Component({
  selector: 'app-skeleton-layout',
  imports: [NgTemplateOutlet, Skeleton, ChannelHeader, HlmTabsImports, NgIcon],
  providers: [provideIcons({lucideHash, lucidePanelLeft})],
  host: {role: 'status', 'aria-busy': 'true', '[attr.aria-label]': 'label()', '[class.community-layout]': "layout() === 'community' || layout() === 'conversation' || layout() === 'message-panel'"},
  template: `
    @if (layout() === 'community' || layout() === 'conversation' || layout() === 'message-panel') {
      <div class="community">
        @if (layout() === 'community') {<div class="sidebar" aria-hidden="true">
          <div class="community-title"><app-skeleton class="community-avatar" /><div class="community-copy"><app-skeleton class="community-name" shape="text" /><app-skeleton class="community-presence" shape="text" /></div></div>
          <div class="channel-group">
            <div class="group-heading"><app-skeleton class="group-label" shape="text" /></div>
            @for (row of rowIndexes(); track row) {
              <div class="channel-row"><app-skeleton class="channel-icon" /><app-skeleton class="channel-name" shape="text" /></div>
            }
          </div>
        </div>
        }
        <div hlmTabs tab="messages" class="conversation">
          @if (layout() !== 'message-panel') {
          <channel-header activePage="messages" [loading]="true">
            <span class="sidebar-toggle"><ng-content select="[skeletonLeadingAction]"><ng-icon name="lucidePanelLeft" size="16px" /></ng-content></span>
            <div class="channel-title" aria-hidden="true"><ng-icon name="lucideHash" size="18px" /><app-skeleton class="title-text" shape="text" /></div>
          </channel-header>
          }
          <ng-container [ngTemplateOutlet]="messages" />
          <app-skeleton class="composer" />
        </div>
      </div>
    } @else if (layout() === 'messages') {
      <ng-container [ngTemplateOutlet]="messages" />
    } @else {
    <div aria-hidden="true" class="layout" [class.form]="layout() === 'form'">
      @if (layout() === 'image') {<app-skeleton class="image" />}
      @else {
        @for (row of rowIndexes(); track row) {
          @switch (layout()) {
            @case ('table') {
              <div class="table-row" [style.grid-template-columns]="'repeat(' + columns() + ', minmax(0, 1fr))'">
                @for (column of columnIndexes(); track column) {<app-skeleton class="text" shape="text" />}
              </div>
            }
            @case ('form') {
              <div class="field"><app-skeleton class="label text" shape="text" /><app-skeleton class="input" /></div>
            }
            @case ('list') {
              <div class="list-row"><app-skeleton class="avatar" shape="circle" />
                <div class="copy"><app-skeleton class="label text" shape="text" /><app-skeleton class="text" shape="text" /></div>
              </div>
            }
          }
        }
      }
    </div>
    }
    <ng-template #messages>
          <div class="messages" aria-hidden="true">
            @for (row of rowIndexes(); track row) {
              <div class="list-row"><app-skeleton class="message-avatar" shape="circle" />
                <div class="copy"><app-skeleton class="label text" shape="text" /><app-skeleton class="text" shape="text" /><app-skeleton class="message-line text" shape="text" /></div>
              </div>
            }
          </div>
    </ng-template>
  `,
  styles: `
    :host {display:block; width:100%; min-width:0; text-align:start;}
    .layout {display:grid; gap:1rem; padding:.75rem 0;}
    .table-row {display:grid; gap:1.5rem; padding:.5rem 0;}
    .text {height:1rem; width:85%;}
    .label {width:45%; max-width:12rem;}
    .field, .copy {display:grid; gap:.75rem; min-width:0;}
    .input {height:2.5rem; width:100%;}
    .form {gap:1.5rem;}
    .list-row {display:flex; align-items:center; gap:.75rem;}
    .avatar {width:2rem; height:2rem; flex:none;}
    .copy {flex:1;}
    .image {width:100%; height:12rem;}
    :host.community-layout {height:100%;}
    .community {display:flex; height:100%; min-height:0;}
    .sidebar {width:var(--sidebar-width,16rem); flex:none; border-right:1px solid var(--border); display:flex; flex-direction:column;}
    .community-title {display:flex; align-items:flex-end; gap:.75rem; min-height:calc(5.5rem + 1px); padding:.75rem; border-bottom:1px solid var(--border);}
    .community-avatar {width:2.25rem; height:2.25rem; flex:none;}
    .community-copy {display:grid; gap:.0625rem; flex:1; min-width:0; padding-inline-end:2rem;}
    .community-name {height:1.3rem; width:100%;}
    .community-presence {height:.875rem; width:2rem;}
    .channel-group {padding:.5rem;}
    .group-heading {height:2rem; display:flex; align-items:center; padding-inline:.5rem;}
    .group-label {height:.75rem; width:6rem;}
    .channel-row {height:2rem; display:flex; align-items:center; gap:.5rem; padding:.5rem;}
    .channel-icon {width:18px; height:18px; flex:none;}
    .channel-name {height:1.25rem; width:45%;}
    .conversation {display:flex; flex:1; min-width:0; flex-direction:column; gap:0; container:channel-header / inline-size;}
    .sidebar-toggle {display:flex; align-items:center; justify-content:center; width:1.75rem; height:1.75rem; flex:none;}
    .channel-title {display:flex; align-items:center; gap:.5rem; min-width:0; flex:1; color:var(--muted-foreground);}
    .channel-title ng-icon {flex:none;}
    .title-text {width:8rem; max-width:100%; height:1.25rem;}
    .messages {display:grid; gap:.5rem; padding:.25rem 1rem; overflow:hidden;}
    .messages .copy {gap:.5rem; padding-block:.25rem;}
    .messages .list-row {align-items:flex-start;}
    .message-avatar {width:2.5rem; height:2.5rem; flex:none;}
    .message-line {width:60%;}
    .composer {height:calc(3rem + 2px); flex:none; margin:auto .5rem .5rem;}
    @media (max-width:767px) {.sidebar {display:none;}}
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SkeletonLayout {
  readonly layout = input<'table' | 'form' | 'list' | 'image' | 'community' | 'conversation' | 'messages' | 'message-panel'>('table');
  readonly label = input('Loading content');
  readonly rows = input(4);
  readonly columns = input(3);
  protected readonly rowIndexes = computed(() => Array.from({length:this.rows()}, (_, index) => index));
  protected readonly columnIndexes = computed(() => Array.from({length:this.columns()}, (_, index) => index));
}
