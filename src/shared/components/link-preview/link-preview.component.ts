import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import type {LinkPreview} from '@core/utils/link-preview';

@Component({
  selector:'link-preview-card',
  template:`<a [href]="preview().url" target="_blank" rel="noopener noreferrer" class="preview-card">
    <span class="thumbnail">@if (imageUrl()) {<img [src]="imageUrl()" alt="" />}<ng-content /></span>
    <span class="copy"><strong>{{preview().title}}</strong><span class="description">{{preview().description}}</span><span class="domain">{{domain()}}</span></span>
  </a>`,
  styles:`
    :host {display:block;max-width:34rem;margin-top:.5rem}
    .preview-card {display:flex;overflow:hidden;border:1px solid var(--border);border-radius:.75rem;color:var(--foreground);text-decoration:none;background:var(--card)}
    .preview-card:hover {background:var(--accent)}
    .thumbnail {position:relative;flex:0 0 7rem;overflow:hidden;--media-renderer-object-fit:cover}
    .thumbnail:empty {display:none}
    .thumbnail > img, :host ::ng-deep .thumbnail > media-display {position:absolute;inset:0;display:block;width:100%;height:100%;max-height:none;min-height:0;border-radius:0;object-fit:cover;overflow:hidden}
    .copy {display:flex;flex-direction:column;gap:.35rem;padding:.75rem;padding-inline-end:var(--link-preview-copy-end-padding,.75rem);min-width:0}
    strong,.description {display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
    .description,.domain {color:var(--muted-foreground);font-size:.875rem}
    .domain {overflow-wrap:anywhere}
  `,
  changeDetection:ChangeDetectionStrategy.OnPush,
})
export class LinkPreviewCard {
  readonly preview = input.required<LinkPreview>();
  readonly imageUrl = input('');
  readonly domain = computed(()=>new URL(this.preview().url).hostname);
}
