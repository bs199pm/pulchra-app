import { Injectable, Injector, TemplateRef, inject, signal } from '@angular/core';
import { OverlayRef } from './overlay-ref';
import { OverlayTooltipContentComponent } from './overlay-tooltip-content';
import { OVERLAY_DATA, OVERLAY_REF } from './overlay.tokens';
import {
  DialogOverlayConfig,
  OverlayContent,
  OverlayEntry,
  OverlayKind,
  OverlayTemplateContext,
  PopoverOverlayConfig,
  PromptOverlayConfig,
  TooltipContent,
  TooltipOverlayConfig,
} from './overlay.types';

@Injectable({ providedIn: 'root' })
export class OverlayService {
  private readonly injector = inject(Injector);
  private readonly entriesSignal = signal<OverlayEntry[]>([]);
  private nextOverlayId = 0;

  readonly entries = this.entriesSignal.asReadonly();

  openDialog<TComponent = unknown, TData = unknown, TResult = unknown>(
    content: OverlayContent<TComponent, TData, TResult>,
    config: DialogOverlayConfig<TComponent, TData> = {}
  ): OverlayRef<TResult> {
    return this.open('dialog', content, {
      hasBackdrop: true,
      closeOnBackdrop: true,
      closeOnOutsideClick: true,
      closeOnEscape: true,
      position: 'center',
      viewportMargin: 16,
      backdrop: {
        darken: true,
        opacity: 0.7,
        blur: 4,
      },
      ...config,
    });
  }

  openPopover<TComponent = unknown, TData = unknown, TResult = unknown>(
    content: OverlayContent<TComponent, TData, TResult>,
    config: PopoverOverlayConfig<TComponent, TData>
  ): OverlayRef<TResult> {
    return this.open('popover', content, {
      placement: 'bottom',
      alignment: 'start',
      offset: 8,
      closeOnOutsideClick: true,
      closeOnEscape: true,
      ...config,
    });
  }

  openTooltip<TComponent = unknown, TData = unknown, TResult = void>(
    content: TooltipContent<TComponent, TData, TResult>,
    config: TooltipOverlayConfig<TComponent, TData>
  ): OverlayRef<TResult> {
    const tooltipConfig = this.tooltipConfig(config);

    if (typeof content === 'string') {
      return this.open('tooltip', OverlayTooltipContentComponent, {
        ...tooltipConfig,
        data: { text: content },
      }) as OverlayRef<TResult>;
    }

    return this.open('tooltip', content, tooltipConfig);
  }

  openPrompt<TComponent = unknown, TData = unknown, TResult = unknown>(
    content: OverlayContent<TComponent, TData, TResult>,
    config: PromptOverlayConfig<TComponent, TData> = {}
  ): OverlayRef<TResult> {
    return this.open('prompt', content, {
      visibleWhen: () => true,
      position: 'bottom',
      viewportMargin: 16,
      closeOnEscape: false,
      ...config,
    });
  }

  close<TResult = unknown>(id: string, result?: TResult): void {
    const entry = this.entriesSignal().find((overlay) => overlay.id === id);

    if (!entry) {
      return;
    }

    const entriesToClose = this.descendantEntries(id);
    this.entriesSignal.update((entries) =>
      entries.filter((overlay) => !entriesToClose.some((closing) => closing.id === overlay.id))
    );

    for (const closingEntry of entriesToClose.reverse()) {
      closingEntry.ref.finishClose(closingEntry.id === id ? result : undefined);
    }
  }

  closeAll(): void {
    for (const entry of this.entriesSignal()) {
      entry.ref.close();
    }
  }

  private open<TComponent, TData, TResult>(
    kind: OverlayKind,
    content: OverlayContent<TComponent, TData, TResult>,
    config:
      | DialogOverlayConfig<TComponent, TData>
      | PopoverOverlayConfig<TComponent, TData>
      | PromptOverlayConfig<TComponent, TData>
      | TooltipOverlayConfig<TComponent, TData>
  ): OverlayRef<TResult> {
    const id = `overlay-${++this.nextOverlayId}`;
    const parentId = this.parentId(config);

    if (kind === 'popover') {
      this.closePopoverConflicts(parentId);
    } else if (kind === 'dialog') {
      this.closeDialogConflicts();
    }

    const ref = new OverlayRef<TResult>(id, (result) => this.close(id, result));
    const templateContext: OverlayTemplateContext<TData, TResult> = {
      $implicit: config.data,
      data: config.data,
      overlayRef: ref,
      close: (result) => ref.close(result),
    };

    const entry: OverlayEntry<TData, TResult> = {
      id,
      parentId,
      kind,
      content,
      contentType: this.isTemplateRef(content) ? 'template' : 'component',
      ref,
      injector: Injector.create({
        parent: this.injector,
        providers: [
          { provide: OVERLAY_REF, useValue: ref },
          { provide: OVERLAY_DATA, useValue: config.data },
        ],
      }),
      templateContext,
      config,
    };

    this.entriesSignal.update((entries) => [...entries, entry]);
    return ref;
  }

  private closePopoverConflicts(parentId: string | undefined): void {
    const entries = this.entriesSignal();
    const conflictingEntries = parentId
      ? entries.filter((entry) => entry.kind === 'popover' && entry.parentId === parentId)
      : entries.filter((entry) => entry.kind === 'popover' && !entry.parentId);

    for (const entry of conflictingEntries) {
      entry.ref.close();
    }
  }

  private closeDialogConflicts(): void {
    const conflictingEntries = this.entriesSignal().filter(
      (entry) => entry.kind === 'dialog' && !entry.parentId
    );

    for (const entry of conflictingEntries) {
      entry.ref.close();
    }
  }

  descendantEntries(id: string): OverlayEntry[] {
    const entries = this.entriesSignal();
    const descendants = new Set<string>([id]);

    let foundDescendant = true;
    while (foundDescendant) {
      foundDescendant = false;

      for (const entry of entries) {
        if (!entry.parentId || descendants.has(entry.id) || !descendants.has(entry.parentId)) {
          continue;
        }

        descendants.add(entry.id);
        foundDescendant = true;
      }
    }

    return entries.filter((entry) => descendants.has(entry.id));
  }

  isDescendantOf(childId: string, ancestorId: string): boolean {
    const visited = new Set<string>();
    const entries = this.entriesSignal();
    let current = entries.find((entry) => entry.id === childId);

    while (current?.parentId) {
      if (visited.has(current.id)) {
        return false;
      }

      visited.add(current.id);

      if (current.parentId === ancestorId) {
        return true;
      }

      const parentId = current.parentId;
      current = entries.find((entry) => entry.id === parentId);
    }

    return false;
  }

  private parentId(
    config:
      | DialogOverlayConfig<any, any>
      | PopoverOverlayConfig<any, any>
      | PromptOverlayConfig<any, any>
      | TooltipOverlayConfig<any, any>
  ): string | undefined {
    if (!('parentRef' in config) || !config.parentRef) {
      return undefined;
    }

    return typeof config.parentRef === 'string' ? config.parentRef : config.parentRef.id;
  }

  private isTemplateRef(value: unknown): value is TemplateRef<unknown> {
    return (
      value instanceof TemplateRef ||
      (
        typeof value === 'object' &&
        value !== null &&
        'createEmbeddedView' in value &&
        typeof (value as { createEmbeddedView: unknown }).createEmbeddedView === 'function'
      )
    );
  }

  private tooltipConfig<TComponent, TData>(
    config: TooltipOverlayConfig<TComponent, TData>
  ): PopoverOverlayConfig<TComponent, TData> {
    const {
      position,
      fallbackPositions,
      placement,
      fallbackPlacements,
      ...panelConfig
    } = config;

    return {
      alignment: 'center',
      offset: 8,
      closeOnOutsideClick: false,
      closeOnEscape: false,
      ...panelConfig,
      placement: placement ?? position ?? 'top',
      fallbackPlacements: fallbackPlacements ?? fallbackPositions,
    };
  }
}
