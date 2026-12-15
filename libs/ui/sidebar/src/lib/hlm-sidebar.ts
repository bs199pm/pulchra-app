import { NgTemplateOutlet } from '@angular/common';
import type { BooleanInput } from '@angular/cdk/coercion';
import {
	booleanAttribute,
	ChangeDetectionStrategy,
	Component,
	computed,
	effect,
	ElementRef,
	inject,
	input,
} from '@angular/core';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { classes, hlm } from '@spartan-ng/helm/utils';
import type { ClassValue } from 'clsx';
import { HlmSidebarService, type SidebarVariant } from './hlm-sidebar.service';
import { injectHlmSidebarConfig } from './hlm-sidebar.token';

@Component({
	selector: 'hlm-sidebar',
	imports: [NgTemplateOutlet, HlmSheetImports],
	changeDetection: ChangeDetectionStrategy.OnPush,
	host: {
		'[style.background]': 'collapsible() === "none" ? surfaceBackground() : null',
		'[style.--content-blur.px]': 'surfaceBlurPx()',
		'[attr.data-slot]': '_dataSlot()',
		'[attr.data-state]': '_dataState()',
		'[attr.data-collapsible]': '_dataCollapsible()',
		'[attr.data-variant]': '_dataVariant()',
		'[attr.data-side]': '_dataSide()',
	},
	template: `
		<ng-template #contentContainer>
			<ng-content />
		</ng-template>

		@if (collapsible() === 'none') {
			<ng-container *ngTemplateOutlet="contentContainer"></ng-container>
		} @else if (_sidebarService.isMobile()) {
			<hlm-sheet
				[aria-label]="ariaLabel()"
				[aria-labelledby]="null"
				[aria-describedby]="null"
				[side]="side()"
				[state]="_sidebarService.openMobile() ? 'open' : 'closed'"
				(stateChanged)="_sidebarService.setOpenMobile($event === 'open')"
				(closed)="_restoreMobileFocus()"
			>
				<hlm-sheet-content
					*hlmSheetPortal="let ctx"
					data-slot="sidebar"
					data-sidebar="sidebar"
					data-mobile="true"
					[class]="_mobileSurfaceComputedClass()"
					[style.background]="surfaceBackground()"
					[style.--content-blur.px]="surfaceBlurPx()"
					[style.--sidebar-width]="sidebarWidthMobile()"
				>
					<div class="flex h-full w-full flex-col">
						<ng-container *ngTemplateOutlet="contentContainer" />
					</div>
				</hlm-sheet-content>
			</hlm-sheet>
		} @else {
			<!-- Sidebar gap on desktop -->
			<div data-slot="sidebar-gap" [class]="_sidebarGapComputedClass()"></div>
			<div data-slot="sidebar-container" [attr.data-side]="_dataSide()" [class]="_sidebarContainerComputedClass()">
				<div data-sidebar="sidebar" data-slot="sidebar-inner" [class]="_desktopSurfaceComputedClass()" [style.background]="surfaceBackground()">
					<ng-container *ngTemplateOutlet="contentContainer" />
				</div>
			</div>
		}
	`,
})
export class HlmSidebar {
	protected readonly _sidebarService = inject(HlmSidebarService);
	private readonly _element = inject<ElementRef<HTMLElement>>(ElementRef);
	private readonly _config = injectHlmSidebarConfig();

	protected _restoreMobileFocus(): void {
		const element = this._element.nativeElement;
		const document = element.ownerDocument;
		// The sheet first restores its captured focus target. An inbox refresh
		// can replace that trigger while the sheet is open, leaving focus on
		// the body. Resolve the current trigger only when restoration failed.
		if (!element.isConnected || document.activeElement !== document.body) return;
		const trigger = element.closest('[data-slot="sidebar-wrapper"]')
			?.querySelector<HTMLButtonElement>('button[data-sidebar="trigger"]');
		if (trigger?.isConnected && !trigger.disabled && trigger.getClientRects().length) {
			trigger.focus({ preventScroll: true });
		}
	}
	public readonly sidebarWidthMobile = input<string>(this._config.sidebarWidthMobile);

	public readonly side = input<'left' | 'right'>('left');
	public readonly ariaLabel = input<string>('Navigation sidebar', { alias: 'aria-label' });
	public readonly variant = input<SidebarVariant>(this._sidebarService.variant());
	public readonly collapsible = input<'offcanvas' | 'icon' | 'none'>('offcanvas');
	public readonly surfaceBackground = input<string>();
	public readonly surfaceBlurPx = input<number>();
	public readonly translucentBackground = input<boolean, BooleanInput>(false, {
		transform: booleanAttribute,
	});

	private readonly _surfaceBackgroundClass = computed(() => {
		if (this.surfaceBackground()) {
			return this.translucentBackground() ? 'backdrop-blur-[var(--content-blur,1.5rem)] backdrop-saturate-[0.9]' : '';
		}
		return this.translucentBackground() ? 'bg-background/60 backdrop-blur-md' : 'bg-sidebar';
	});

	protected readonly _mobileSurfaceComputedClass = computed(() =>
		hlm(
			this._surfaceBackgroundClass(),
			'text-sidebar-foreground h-svh w-(--sidebar-width) touch-pan-y p-0 [&>button]:hidden',
		),
	);

	protected readonly _desktopSurfaceComputedClass = computed(() =>
		hlm(
			this._surfaceBackgroundClass(),
			'group-data-[variant=floating]:ring-sidebar-border group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:shadow-sm group-data-[variant=floating]:ring-1 flex size-full flex-col',
		),
	);

	protected readonly _sidebarGapComputedClass = computed(() =>
		hlm(
			'transition-[width] duration-200 ease-linear relative w-(--sidebar-width) bg-transparent',
			'group-data-[collapsible=offcanvas]:w-0',
			'group-data-[side=right]:rotate-180',
			this.variant() === 'floating' || this.variant() === 'inset'
				? 'group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]'
				: 'group-data-[collapsible=icon]:w-(--sidebar-width-icon)',
		),
	);

	public readonly sidebarContainerClass = input<ClassValue>('');
	protected readonly _sidebarContainerComputedClass = computed(() =>
		hlm(
			'fixed top-[var(--site-header-height,0rem)] bottom-0 z-10 hidden h-auto w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex',
			this.variant() === 'floating' || this.variant() === 'inset'
				? 'p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]'
				: 'group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l',
			this.sidebarContainerClass(),
		),
	);

	protected readonly _dataSlot = computed(() => {
		return !this._sidebarService.isMobile() ? 'sidebar' : undefined;
	});

	private readonly _collapsibleAndNonMobile = computed(() => {
		return this.collapsible() !== 'none' && !this._sidebarService.isMobile();
	});

	protected readonly _dataState = computed(() => {
		return this._collapsibleAndNonMobile() ? this._sidebarService.state() : undefined;
	});

	protected readonly _dataCollapsible = computed(() => {
		if (this._collapsibleAndNonMobile()) {
			return this._sidebarService.state() === 'collapsed' ? this.collapsible() : '';
		}
		return undefined;
	});

	protected readonly _dataVariant = computed(() => {
		return this._collapsibleAndNonMobile() ? this.variant() : undefined;
	});

	protected readonly _dataSide = computed(() => {
		return this._collapsibleAndNonMobile() ? this.side() : undefined;
	});

	constructor() {
		// Sync variant input with service
		effect(() => {
			this._sidebarService.setVariant(this.variant());
		});

		classes(() => {
			if (this.collapsible() === 'none') {
				return hlm(
					this._surfaceBackgroundClass(),
					'text-sidebar-foreground flex h-svh w-(--sidebar-width) flex-col',
				);
			} else if (this._sidebarService.isMobile()) {
				return '';
			} else {
				return hlm('group peer text-sidebar-foreground hidden md:block');
			}
		});
	}
}
