import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {type DisplayNameStyleLayers, synchronizeDisplayNameAnimation} from './display-name-style';

let sequence = 0;

@Component({
  selector: 'span[nameFill]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style]': 'nameFill()?.composite ? null : nameFill()?.fill',
    '[class.composite-name]': '!!nameFill()?.composite',
    '(animationstart)': 'synchronize($event)',
  },
  template: `{{ nameText() }}@if (nameFill()?.composite; as paint) {
      <svg width="0" height="0" aria-hidden="true" focusable="false">
        <filter [attr.id]="filterId" primitiveUnits="objectBoundingBox" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
          <feOffset in="SourceGraphic" dy="-0.5" result="gradient" />
          <feComposite in="gradient" in2="SourceAlpha" operator="in" />
        </filter>
      </svg>
      <span class="planes" aria-hidden="true" [attr.data-name]="nameText()" [style.filter]="'url(#' + filterId + ')'">
        <span class="paint" [style]="paint" (animationstart)="synchronize($event)"></span>
      </span>
    }
  `,
  styles: `
    /* Keep native text for sizing, selection and accessibility. Blend the complete
       swatch below a copy of the glyphs, then apply their coverage just once.
       Clipping each background separately tints antialiased edges. */
    :host(.composite-name) { color: transparent; -webkit-text-fill-color: transparent; }
    svg, .planes { position: absolute; top: 0; left: 0; pointer-events: none; }
    .planes { display: block; width: 100%; height: 200%; user-select: none; }
    .planes::before, .paint { display: block; height: 50%; }
    .planes::before {
      content: attr(data-name);
      box-sizing: border-box;
      padding: var(--effect-bleed);
      overflow: hidden;
      text-overflow: ellipsis;
      color: white;
      -webkit-text-fill-color: white;
    }
    @media (prefers-reduced-motion: reduce) {
      .paint { animation: none !important; }
    }
  `,
})
export class NameFill {
  readonly nameFill = input.required<DisplayNameStyleLayers | null | undefined>();
  readonly nameText = input.required<string>();
  protected readonly filterId = 'name-fill-' + ++sequence;
  protected readonly synchronize = synchronizeDisplayNameAnimation;
}
