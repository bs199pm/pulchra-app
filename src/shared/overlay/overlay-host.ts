import { NgClass, NgComponentOutlet, NgStyle, NgTemplateOutlet } from '@angular/common';
import { Component, HostListener, TemplateRef, Type, effect, inject, signal } from '@angular/core';
import {ActiveStories} from '@core/services/posts/active-stories';
import { OverlayService } from './overlay.service';
import { ProfileOverlayLayerDirective } from './profile-overlay-layer.directive';
import { PopoverGeometryDirective, type PopoverGeometry } from './popover-geometry.directive';
import {
  DialogBackdropConfig,
  DialogOverlayConfig,
  OverlayEntry,
  OverlayPanelOptions,
  PopoverAnchor,
  PopoverOverlayConfig,
  PopoverPlacement,
  PromptOverlayConfig,
  OverlayTemplateContext,
} from './overlay.types';

interface OverlayStyle {
  [key: string]: string | number | undefined;
  bottom?: string;
  display?: string;
  height?: string;
  left?: string;
  maxHeight?: string;
  maxWidth?: string;
  minHeight?: string;
  minWidth?: string;
  right?: string;
  top?: string;
  transform?: string;
  width?: string;
  boxShadow?: string;
  zIndex?: number;
}

type BackdropOverlayConfig = DialogOverlayConfig | PopoverOverlayConfig;

@Component({
  selector: 'app-overlay-host',
  imports: [NgClass, NgComponentOutlet, NgStyle, NgTemplateOutlet, ProfileOverlayLayerDirective, PopoverGeometryDirective],
  templateUrl: './overlay-host.html',
  styleUrl: './overlay-host.css',
})
export class OverlayHostComponent {
  protected readonly storyViewer = signal<Type<unknown> | null>(null);

  constructor() {
    const stories = inject(ActiveStories, {optional:true});
    effect(() => {
      if (this.storyViewer() || !stories?.viewerRequest()) return;
      void import('../components/story-viewer/story-viewer.component').then(module =>
        this.storyViewer.set(module.StoryViewerComponent));
    });
  }
  readonly overlays = inject(OverlayService);
  private readonly panelGeometry = new WeakMap<OverlayEntry, PopoverGeometry>();
  private readonly geometryRevision = signal(0);

  updatePopoverGeometry(entry: OverlayEntry, geometry: PopoverGeometry): void {
    this.panelGeometry.set(entry, geometry);
    this.geometryRevision.update(revision => revision + 1);
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    const closableEntry = [...this.overlays.entries()]
      .reverse()
      .find((entry) => entry.config.closeOnEscape !== false);

    if (!closableEntry) {
      return;
    }

    event.preventDefault();
    closableEntry.ref.close();
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent): void {
    const path = event.composedPath();
    const entries = this.overlays.entries();

    for (const entry of [...entries].reverse()) {
      if (!this.isAnchoredOverlay(entry)) {
        continue;
      }

      const config = entry.config as PopoverOverlayConfig;

      if (config.closeOnOutsideClick === false) {
        continue;
      }

      if (this.pathContainsPopover(path, entry)) {
        continue;
      }

      this.outsideCloseTarget(entry, path, entries).ref.close();
      return;
    }
  }

  closeFromBackdrop(entry: OverlayEntry): void {
    const config = entry.config as BackdropOverlayConfig;

    if (this.closesFromBackdrop(config)) {
      entry.ref.close();
    }
  }

  panelStyle(entry: OverlayEntry, index: number): OverlayStyle {
    if (this.isAnchoredOverlay(entry)) {
      return this.popoverStyle(entry, index);
    }

    if (entry.kind === 'prompt') {
      return this.promptStyle(entry, index);
    }

    return this.dialogStyle(entry, index);
  }

  backdropStyle(entry: OverlayEntry, index: number): OverlayStyle {
    const config = entry.config as BackdropOverlayConfig;
    const backdropConfig = config.backdrop === false ? { darken: false } : (config.backdrop ?? {});
    const spotlightRect = this.backdropSpotlightRect(config);

    const style: OverlayStyle = {
      zIndex: this.zIndex(entry, index, 0),
      '--overlay-backdrop-background': this.backdropBackground(backdropConfig),
      '--overlay-backdrop-filter': this.backdropFilter(backdropConfig),
    };

    if (spotlightRect) {
      style['--overlay-backdrop-clip-path'] = this.spotlightClipPath(spotlightRect);
    }

    return style;
  }

  hasBackdrop(entry: OverlayEntry): boolean {
    const config = entry.config as BackdropOverlayConfig;

    if (entry.kind === 'dialog') {
      return config.hasBackdrop !== false;
    }

    return entry.kind === 'popover' && config.hasBackdrop === true;
  }

  isVisible(entry: OverlayEntry): boolean {
    if (entry.kind !== 'prompt') {
      return true;
    }

    return (entry.config as PromptOverlayConfig).visibleWhen?.() ?? true;
  }

  panelClasses(entry: OverlayEntry): string[] {
    return this.normalizeClasses(entry.config.panelClass);
  }

  backdropClasses(entry: OverlayEntry): string[] {
    const config = entry.config as BackdropOverlayConfig;
    const classes = this.normalizeClasses(config.backdropClass);

    if (config.backdropSpotlightAnchor) {
      classes.push('overlay-backdrop--spotlight');
    }

    return classes;
  }

  panelPointerEnter(entry: OverlayEntry, event: PointerEvent): void {
    entry.config.panelPointerLifecycle?.pointerEnter?.(event, entry.ref);
  }

  panelPointerLeave(entry: OverlayEntry, event: PointerEvent): void {
    entry.config.panelPointerLifecycle?.pointerLeave?.(event, entry.ref);
  }

  panelPointerCancel(entry: OverlayEntry, event: PointerEvent): void {
    entry.config.panelPointerLifecycle?.pointerCancel?.(event, entry.ref);
  }

  componentContent(entry: OverlayEntry): Type<unknown> | null {
    return entry.contentType === 'component' ? (entry.content as Type<unknown>) : null;
  }

  templateContent(
    entry: OverlayEntry
  ): TemplateRef<OverlayTemplateContext<unknown, unknown>> | null {
    return entry.contentType === 'template'
      ? (entry.content as TemplateRef<OverlayTemplateContext<unknown, unknown>>)
      : null;
  }

  componentInputs(entry: OverlayEntry): Record<string, unknown> {
    return { ...(entry.config.inputs ?? {}) };
  }

  private dialogStyle(entry: OverlayEntry, index: number): OverlayStyle {
    const config = entry.config as DialogOverlayConfig;
    const margin = config.viewportMargin ?? 16;
    const offsetX = config.offsetX ?? 0;
    const offsetY = config.offsetY ?? 0;
    const style = this.basePanelStyle(entry.config, index);

    style.maxWidth = config.maxWidth ?? `calc(100vw - ${margin * 2}px)`;
    style.maxHeight = config.maxHeight ?? `calc(100vh - var(--desktop-titlebar-height, 0px) - ${margin * 2}px)`;
    this.applyViewportPosition(style, config.position ?? 'center', margin, offsetX, offsetY);

    return style;
  }

  private promptStyle(entry: OverlayEntry, index: number): OverlayStyle {
    const config = entry.config as PromptOverlayConfig;
    const margin = config.viewportMargin ?? 16;
    const offsetX = config.offsetX ?? 0;
    const offsetY = config.offsetY ?? 0;
    const style = this.basePanelStyle(entry.config, index);

    style.maxWidth = config.maxWidth ?? `calc(100vw - ${margin * 2}px)`;
    style.maxHeight = config.maxHeight ?? `calc(100vh - var(--desktop-titlebar-height, 0px) - ${margin * 2}px)`;
    this.applyViewportPosition(style, config.position ?? 'bottom', margin, offsetX, offsetY);

    return style;
  }

  private applyViewportPosition(
    style: OverlayStyle,
    position: NonNullable<DialogOverlayConfig['position']>,
    margin: number,
    offsetX: number,
    offsetY: number
  ): void {
    switch (position) {
      case 'top':
        style.top = `calc(var(--desktop-titlebar-height, 0px) + ${margin + offsetY}px)`;
        style.left = `calc(50% + ${offsetX}px)`;
        style.transform = 'translateX(-50%)';
        break;
      case 'bottom':
        style.bottom = `${margin - offsetY}px`;
        style.left = `calc(50% + ${offsetX}px)`;
        style.transform = 'translateX(-50%)';
        break;
      case 'left':
        style.left = `${margin + offsetX}px`;
        style.top = `calc(50% + var(--desktop-titlebar-height, 0px) / 2 + ${offsetY}px)`;
        style.transform = 'translateY(-50%)';
        break;
      case 'right':
        style.right = `${margin - offsetX}px`;
        style.top = `calc(50% + var(--desktop-titlebar-height, 0px) / 2 + ${offsetY}px)`;
        style.transform = 'translateY(-50%)';
        break;
      case 'top-left':
        style.top = `calc(var(--desktop-titlebar-height, 0px) + ${margin + offsetY}px)`;
        style.left = `${margin + offsetX}px`;
        break;
      case 'top-right':
        style.top = `calc(var(--desktop-titlebar-height, 0px) + ${margin + offsetY}px)`;
        style.right = `${margin - offsetX}px`;
        break;
      case 'bottom-left':
        style.bottom = `${margin - offsetY}px`;
        style.left = `${margin + offsetX}px`;
        break;
      case 'bottom-right':
        style.bottom = `${margin - offsetY}px`;
        style.right = `${margin - offsetX}px`;
        break;
      case 'center':
      default:
        style.left = `calc(50% + ${offsetX}px)`;
        style.top = `calc(50% + var(--desktop-titlebar-height, 0px) / 2 + ${offsetY}px)`;
        style.transform = 'translate(-50%, -50%)';
        break;
    }
  }

  private popoverStyle(entry: OverlayEntry, index: number): OverlayStyle {
    this.geometryRevision();
    const config = entry.config as PopoverOverlayConfig;
    const rect = this.anchorRect(config.anchor);
    const style = this.basePanelStyle(entry.config, index);
    // Measure before showing the panel so a tall picker never flashes offscreen.
    // Opacity preserves the composer's initial search-field focus.
    style['opacity'] = this.panelGeometry.has(entry) ? '1' : '0';

    if (!rect) {
      return { ...style, display: 'none' };
    }

    const offset = config.offset ?? 8;
    const placement = this.popoverPlacement(entry, config, rect);
    const alignment = config.alignment ?? 'start';

    if (placement === 'top' || placement === 'bottom') {
      const anchorX = this.horizontalAttachmentPoint(rect, alignment);

      const anchorY = placement === 'top' ? rect.top - offset : rect.bottom + offset;
      style.top = `${anchorY}px`;
      style.left = `${anchorX}px`;
      style.transform = [
        this.constrainedTranslateX(anchorX, this.horizontalAlignmentTranslate(alignment)),
        this.constrainedTranslateY(anchorY, placement === 'top' ? '-100%' : '0px'),
      ].filter(Boolean).join(' ');
    } else {
      const anchorY = this.verticalAttachmentPoint(rect, alignment);

      const anchorX = placement === 'left' ? rect.left - offset : rect.right + offset;
      style.left = `${anchorX}px`;
      style.top = `${anchorY}px`;
      style.transform = [
        this.constrainedTranslateX(anchorX, placement === 'left' ? '-100%' : '0px'),
        this.constrainedTranslateY(anchorY, this.verticalAlignmentTranslate(alignment)),
      ].filter(Boolean).join(' ');
    }

    if (config.matchAnchorWidth && !config.width) {
      style.width = `${rect.width}px`;
    }

    style.maxWidth = `min(${config.maxWidth ?? '100vw'}, calc(100vw - 24px))`;
    style.maxHeight = `min(${config.maxHeight ?? '100vh'}, calc(100vh - var(--desktop-titlebar-height, 0px) - 24px))`;

    if (config.boxShadow === false) {
      style.boxShadow = 'none';
    } else if (typeof config.boxShadow === 'string') {
      style.boxShadow = config.boxShadow;
    }

    return style;
  }

  private basePanelStyle(config: OverlayPanelOptions & { zIndex?: number }, index: number): OverlayStyle {
    const style: OverlayStyle = {
      zIndex: (config.zIndex ?? 1000) + index * 2 + 1,
    };

    if (config.width) {
      style.width = config.width;
    }

    if (config.minWidth) {
      style.minWidth = config.minWidth;
    }

    if (config.maxWidth) {
      style.maxWidth = config.maxWidth;
    }

    if (config.height) {
      style.height = config.height;
    }

    if (config.minHeight) {
      style.minHeight = config.minHeight;
    }

    if (config.maxHeight) {
      style.maxHeight = config.maxHeight;
    }

    return style;
  }

  private zIndex(entry: OverlayEntry, index: number, layer: number): number {
    return (entry.config.zIndex ?? 1000) + index * 2 + layer;
  }

  private closesFromBackdrop(config: BackdropOverlayConfig): boolean {
    return config.closeOnOutsideClick ?? config.closeOnBackdrop ?? true;
  }

  private backdropSpotlightRect(config: BackdropOverlayConfig): DOMRect | null {
    if (!config.backdropSpotlightAnchor) {
      return null;
    }

    return this.anchorRect(config.backdropSpotlightAnchor);
  }

  private spotlightClipPath(rect: DOMRect): string {
    const padding = 4;
    const left = Math.max(0, rect.left - padding);
    const top = Math.max(0, rect.top - padding);
    const right = Math.min(window.innerWidth, rect.right + padding);
    const bottom = Math.min(window.innerHeight, rect.bottom + padding);

    return [
      'polygon(evenodd,',
      '0 0, 100% 0, 100% 100%, 0 100%, 0 0,',
      `${left}px ${top}px,`,
      `${left}px ${bottom}px,`,
      `${right}px ${bottom}px,`,
      `${right}px ${top}px,`,
      `${left}px ${top}px)`,
    ].join(' ');
  }

  private backdropBackground(config: DialogBackdropConfig): string {
    if (config.darken === false) {
      return 'transparent';
    }

    const opacity = Math.round(Math.max(0, Math.min(config.opacity ?? 0.7, 1)) * 100);
    return `rgb(0 0 0 / ${opacity}%)`;
  }

  private backdropFilter(config: DialogBackdropConfig): string {
    if (!config.blur) {
      return 'none';
    }

    return `blur(${config.blur === true ? 4 : config.blur}px)`;
  }

  private popoverPlacement(
    entry: OverlayEntry,
    config: PopoverOverlayConfig,
    rect: DOMRect
  ): PopoverPlacement {
    const preferred = config.placement ?? 'bottom';
    const fallbackPlacements =
      config.fallbackPlacements === false
        ? []
        : config.fallbackPlacements ?? this.defaultFallbackPlacements(preferred);

    for (const placement of [preferred, ...fallbackPlacements]) {
      if (this.popoverPlacementFits(placement, entry, config, rect)) {
        return placement;
      }
    }

    return preferred;
  }

  private defaultFallbackPlacements(preferred: PopoverPlacement): PopoverPlacement[] {
    const opposite: Record<PopoverPlacement, PopoverPlacement> = {
      top: 'bottom',
      bottom: 'top',
      left: 'right',
      right: 'left',
    };

    const placements: PopoverPlacement[] = [opposite[preferred], 'bottom', 'top', 'right', 'left'];

    return placements.filter(
      (placement, index, placements) =>
        placement !== preferred && placements.indexOf(placement) === index
    );
  }

  private popoverPlacementFits(
    placement: PopoverPlacement,
    entry: OverlayEntry,
    config: PopoverOverlayConfig,
    rect: DOMRect
  ): boolean {
    const viewportMargin = 12;
    const offset = config.offset ?? 8;
    const measured = this.panelGeometry.get(entry);
    const size = measured ?? {width: 0, height: 0};

    switch (placement) {
      case 'top':
        return rect.top - offset - size.height >= viewportMargin + (measured?.titlebarHeight ?? 0);
      case 'bottom':
        return rect.bottom + offset + size.height <= window.innerHeight - viewportMargin;
      case 'left':
        return rect.left - offset - size.width >= viewportMargin;
      case 'right':
        return rect.right + offset + size.width <= window.innerWidth - viewportMargin;
      default:
        return false;
    }
  }

  private horizontalAttachmentPoint(
    rect: DOMRect,
    alignment: 'start' | 'center' | 'end'
  ): number {
    if (alignment === 'center') {
      return rect.left + rect.width / 2;
    }

    if (alignment === 'end') {
      return rect.right;
    }

    return rect.left;
  }

  private verticalAttachmentPoint(
    rect: DOMRect,
    alignment: 'start' | 'center' | 'end'
  ): number {
    if (alignment === 'center') {
      return rect.top + rect.height / 2;
    }

    if (alignment === 'end') {
      return rect.bottom;
    }

    return rect.top;
  }

  private horizontalAlignmentTranslate(alignment: 'start' | 'center' | 'end'): string {
    if (alignment === 'center') {
      return '-50%';
    }

    if (alignment === 'end') {
      return '-100%';
    }

    return '0px';
  }

  private verticalAlignmentTranslate(alignment: 'start' | 'center' | 'end'): string {
    if (alignment === 'center') {
      return '-50%';
    }

    if (alignment === 'end') {
      return '-100%';
    }

    return '0px';
  }

  private constrainedTranslateX(anchorX: number, preferredTranslate: string): string {
    return `translateX(clamp(calc(12px - ${anchorX}px), ${preferredTranslate}, calc(100vw - 12px - ${anchorX}px - 100%)))`;
  }

  private constrainedTranslateY(anchorY: number, preferredTranslate: string): string {
    return `translateY(clamp(calc(var(--desktop-titlebar-height, 0px) + 12px - ${anchorY}px), ${preferredTranslate}, calc(100vh - 12px - ${anchorY}px - 100%)))`;
  }

  private anchorRect(anchor: PopoverAnchor): DOMRect | null {
    const target = typeof anchor === 'function' ? anchor() : anchor;

    if (!target) {
      return null;
    }

    if (this.isElementRef(target)) {
      return target.nativeElement.getBoundingClientRect();
    }

    if (this.isElement(target)) {
      return target.getBoundingClientRect();
    }

    return target;
  }

  private pathContainsOverlayTree(path: EventTarget[], id: string): boolean {
    return path.some((target) => {
      if (!this.isElement(target)) {
        return false;
      }

      const overlayId = target.dataset['overlayId'];
      const overlayParentId = target.dataset['overlayParentId'];

      return (
        this.overlayIDBelongsToTree(overlayId, id)
        || this.overlayIDBelongsToTree(overlayParentId, id)
      );
    });
  }

  private overlayIDBelongsToTree(overlayID: string | undefined, treeRootID: string): boolean {
    return !!overlayID && (
      overlayID === treeRootID
      || this.overlays.isDescendantOf(overlayID, treeRootID)
    );
  }

  private pathContainsPopover(path: EventTarget[], entry: OverlayEntry): boolean {
    const config = entry.config as PopoverOverlayConfig;
    const containsAnchor = this.pathContainsAnchor(path, config.anchor);

    return (
      this.pathContainsOverlayTree(path, entry.id) ||
      (containsAnchor && !this.pathContainsAncestorOverlay(path, entry))
    );
  }

  private isAnchoredOverlay(entry: OverlayEntry): boolean {
    return entry.kind === 'popover' || entry.kind === 'tooltip';
  }

  private outsideCloseTarget(
    entry: OverlayEntry,
    path: EventTarget[],
    entries: OverlayEntry[]
  ): OverlayEntry {
    let target = entry;
    let parent = this.parentPopover(target, entries);

    while (
      parent &&
      (parent.config as PopoverOverlayConfig).closeOnOutsideClick !== false &&
      !this.pathContainsPopover(path, parent)
    ) {
      target = parent;
      parent = this.parentPopover(target, entries);
    }

    return target;
  }

  private parentPopover(entry: OverlayEntry, entries: OverlayEntry[]): OverlayEntry | null {
    if (!entry.parentId) {
      return null;
    }

    const parent = entries.find((candidate) => candidate.id === entry.parentId);
    return parent?.kind === 'popover' ? parent : null;
  }

  private pathContainsAncestorOverlay(path: EventTarget[], entry: OverlayEntry): boolean {
    let current = entry;

    while (current.parentId) {
      const parentId = current.parentId;

      if (this.pathContainsExactOverlay(path, parentId)) {
        return true;
      }

      const parent = this.overlays.entries().find((candidate) => candidate.id === parentId);

      if (!parent) {
        return false;
      }

      current = parent;
    }

    return false;
  }

  private pathContainsExactOverlay(path: EventTarget[], id: string): boolean {
    return path.some(
      (target) => this.isElement(target) && target.dataset['overlayId'] === id
    );
  }

  private pathContainsAnchor(path: EventTarget[], anchor: PopoverAnchor): boolean {
    const target = typeof anchor === 'function' ? anchor() : anchor;

    if (!target) {
      return false;
    }

    const element = this.isElementRef(target) ? target.nativeElement : this.isElement(target) ? target : null;

    return !!element && path.includes(element);
  }

  private normalizeClasses(classes: string | string[] | undefined): string[] {
    if (!classes) {
      return [];
    }

    return Array.isArray(classes) ? classes : [classes];
  }

  private isElementRef(value: unknown): value is { nativeElement: HTMLElement } {
    return (
      typeof value === 'object' &&
      value !== null &&
      'nativeElement' in value &&
      this.isElement((value as { nativeElement: unknown }).nativeElement)
    );
  }

  private isElement(value: unknown): value is HTMLElement {
    return value instanceof HTMLElement;
  }
}
