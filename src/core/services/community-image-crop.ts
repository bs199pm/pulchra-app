import {ChangeDetectionStrategy, Component, Injectable, inject, signal, computed} from '@angular/core';
import {BrnDialogRef, injectBrnDialogContext} from '@spartan-ng/brain/dialog';
import {HlmDialogImports, HlmDialogService} from '@spartan-ng/helm/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {firstValueFrom} from 'rxjs';

interface CropSelection {x: number; y: number; width: number; height: number;}

export interface ChannelIconCrop {x: number; y: number; zoom: number;}
type ImageKind = 'avatar' | 'profile' | 'banner' | 'channel' | 'role' | 'emoji';
interface CropImage {url: string; width: number; height: number; kind: ImageKind;}

@Component({
  selector: 'community-image-crop',
  imports: [HlmDialogImports, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog-header>
      <h2 hlmDialogTitle>{{ data.kind === 'profile' ? 'Crop profile picture' : data.kind === 'banner' ? 'Crop community banner' : data.kind === 'channel' ? 'Crop channel icon' : data.kind === 'emoji' ? 'Crop community emoji' : data.kind === 'role' ? 'Crop role icon' : 'Crop community picture' }}</h2>
    </hlm-dialog-header>
    <div class="crop-preview" (wheel)="wheelZoom($event)" [style.aspect-ratio]="data.width + ' / ' + data.height"
      [style.width]="'min(100%, 18rem, ' + (45 * data.width / data.height) + 'vh)'">
      <img class="crop-background" [src]="data.url" [alt]="data.kind === 'profile' ? 'Full profile picture' : 'Full community picture'" draggable="false" />
      <div class="crop-window" role="group" tabindex="0" [attr.aria-label]="data.kind === 'banner' ? 'Banner crop position' : 'Square crop position'" [class.crop-window--role]="data.kind === 'role' || data.kind === 'emoji'" [class.crop-window--channel]="data.kind === 'channel'" [class.crop-window--banner]="data.kind === 'banner'"
        [class.crop-window--profile]="data.kind === 'profile'"
        [style.width.%]="100 * crop().width / data.width" [style.height.%]="100 * crop().height / data.height"
        [style.left.%]="100 * crop().x / data.width" [style.top.%]="100 * crop().y / data.height"
        (pointerdown)="startDrag($event)" (pointermove)="drag($event)" (keydown)="moveWithKeys($event)">
        <img class="crop-selection" [src]="data.url" alt="" draggable="false"
          [style.width.%]="100 * data.width / crop().width" [style.height.%]="100 * data.height / crop().height"
          [style.left.%]="-100 * crop().x / crop().width" [style.top.%]="-100 * crop().y / crop().height" />
      </div>
    <div class="zoom-controls" role="group" aria-label="Crop zoom">
      <button hlmBtn type="button" variant="outline" aria-label="Zoom out" [disabled]="zoom() <= 1" (click)="changeZoom(-0.25)">&minus;</button>
      <output aria-live="polite">{{ zoom() * 100 }}%</output>
      <button hlmBtn type="button" variant="outline" aria-label="Zoom in" [disabled]="zoom() >= 4" (click)="changeZoom(0.25)">+</button>
    </div>
    </div>
    <hlm-dialog-footer>
      <button hlmBtn type="button" variant="outline" (click)="dialog.close(null)">Cancel</button>
      <button hlmBtn type="button" (click)="dialog.close(crop())">Use picture</button>
    </hlm-dialog-footer>
  `,
  styles: `
    :host { display: grid; gap: 1rem; min-width: 0; }
    .crop-preview { position: relative; justify-self: center; overflow: hidden; }
    img { display: block; width: 100%; height: 100%; user-select: none; pointer-events: none; }
    .crop-background { filter: blur(2px) brightness(.4); }
    .crop-selection { position: absolute; max-width: none; }
    .crop-window { position: absolute; box-sizing: border-box; border-radius: 16.667%; overflow: hidden;
      cursor: grab; touch-action: none; }
    .crop-window--channel { border-radius: 9.375%; }
    .crop-window--profile { border-radius: 50%; }
    .crop-window--banner, .crop-window--role { border-radius: 0; }
    .crop-window::after { content: ''; position: absolute; inset: 0; border: 2px solid white;
      border-radius: inherit; pointer-events: none; }
    .zoom-controls { position: absolute; z-index: 1; bottom: .5rem; left: 50%; transform: translateX(-50%);
      display: flex; align-items: center; justify-content: center; gap: .5rem; padding: .25rem;
      border-radius: .75rem; background: rgb(0 0 0 / 75%); color: white; backdrop-filter: blur(6px); }
    output { min-width: 4ch; text-align: center; font-variant-numeric: tabular-nums; }
    .crop-window:active { cursor: grabbing; }
    .crop-window:focus-visible::after { box-shadow: inset 0 0 0 2px var(--primary); }
  `,
})
export class CommunityImageCrop {
  readonly data = injectBrnDialogContext<CropImage>();
  readonly dialog = inject<BrnDialogRef<CropSelection | null>>(BrnDialogRef);
  readonly zoom = signal(1);
  private readonly center = signal({x: this.data.width / 2, y: this.data.height / 2});
  readonly crop = computed<CropSelection>(() => {
    const ratio = this.data.kind === 'banner' ? 3 : 1;
    const width = Math.min(this.data.width, this.data.height * ratio) / this.zoom();
    const height = width / ratio;
    return {width, height, x: Math.max(0, Math.min(this.data.width - width, this.center().x - width / 2)),
      y: Math.max(0, Math.min(this.data.height - height, this.center().y - height / 2))};
  });
  private dragStart = {x: 0, y: 0, cropX: 0, cropY: 0, scale: 1};

  wheelZoom(event: WheelEvent): void {
    event.preventDefault();
    if (event.deltaY) this.changeZoom(event.deltaY < 0 ? 0.25 : -0.25);
  }

  changeZoom(delta: number): void {
    const crop = this.crop();
    this.center.set({x: crop.x + crop.width / 2, y: crop.y + crop.height / 2});
    this.zoom.update(value => Math.max(1, Math.min(4, value + delta)));
  }

  private move(x: number, y: number): void {
    const {width, height} = this.crop();
    this.center.set({x: Math.max(0, Math.min(this.data.width - width, x)) + width / 2,
      y: Math.max(0, Math.min(this.data.height - height, y)) + height / 2});
  }

  startDrag(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    target.focus();
    event.preventDefault();
    const crop = this.crop();
    this.dragStart = {x: event.clientX, y: event.clientY, cropX: crop.x, cropY: crop.y,
      scale: this.data.width / target.parentElement!.getBoundingClientRect().width};
  }

  drag(event: PointerEvent): void {
    if (!(event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) return;
    const start = this.dragStart;
    this.move(start.cropX + (event.clientX - start.x) * start.scale,
      start.cropY + (event.clientY - start.y) * start.scale);
  }

  moveWithKeys(event: KeyboardEvent): void {
    const {x, y, width, height} = this.crop();
    const delta = Math.min(width, height) * (event.shiftKey ? 0.1 : 0.01);
    switch (event.key) {
      case 'ArrowLeft': this.move(x - delta, y); break;
      case 'ArrowUp': this.move(x, y - delta); break;
      case 'ArrowRight': this.move(x + delta, y); break;
      case 'ArrowDown': this.move(x, y + delta); break;
      case 'Home': this.move(0, 0); break;
      case 'End': this.move(this.data.width - width, this.data.height - height); break;
      default: return;
    }
    event.preventDefault();
  }

}

@Injectable({providedIn: 'root'})
export class CommunityImageCropService {
  private readonly dialogs = inject(HlmDialogService);

  async prepare(file: File, kind: 'avatar' | 'profile' | 'banner'): Promise<Blob | null> {
    return (await this.process(file, kind))?.image ?? null;
  }

  async channel(file: File): Promise<{image: Blob; crop: ChannelIconCrop} | null> {
    return this.process(file, 'channel');
  }

  async emoji(file: File): Promise<{image: Blob; crop: ChannelIconCrop} | null> {
    return this.process(file, 'emoji');
  }

  async role(file: File): Promise<{image: Blob; crop: ChannelIconCrop} | null> {
    return this.process(file, 'role');
  }

  private async process(file: File, kind: ImageKind): Promise<{image: Blob; crop: ChannelIconCrop} | null> {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!width || !height || width * height > 40_000_000) throw new Error('Image dimensions exceed the limit.');
      const dialog = this.dialogs.open<CropSelection | null, CropImage>(CommunityImageCrop, {
        context: {url, width, height, kind}, closeOnOutsidePointerEvents: false,
        contentClass: 'w-[min(24rem,calc(100vw-2rem))]',
      });
      const selected = await firstValueFrom(dialog.closed$, {defaultValue: null});
      if (selected == null) return null;
      const {x, y, width: cropWidth, height: cropHeight} = selected;
      const canvas = document.createElement('canvas');
      canvas.width = kind === 'banner' ? 600 : Math.min(kind === 'emoji' ? 40 : kind === 'role' ? 16 : kind === 'channel' ? 64 : 128, width, height);
      canvas.height = kind === 'banner' ? 200 : canvas.width;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image processing is unavailable.');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, x, y,
        cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      // Lossless intermediate: the host performs the single WebP compression pass.
      const imageBlob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error('Could not prepare image.')), 'image/png'));
      return {image: imageBlob, crop: {
        x: width === cropWidth ? 0.5 : x / (width - cropWidth),
        y: height === cropHeight ? 0.5 : y / (height - cropHeight),
        zoom: Math.min(width, height) / cropWidth,
      }};
    } finally { URL.revokeObjectURL(url); }
  }
}
