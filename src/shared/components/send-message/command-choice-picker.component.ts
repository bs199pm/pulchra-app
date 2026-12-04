import {reportError} from '@core/services/report-error';
import {NgTemplateOutlet} from '@angular/common';
import {ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, viewChild, viewChildren} from '@angular/core';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {BrnCombobox, BrnComboboxContent, BrnComboboxInput, BrnComboboxItem, BrnComboboxList, BrnComboboxTrigger} from '@spartan-ng/brain/combobox';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronDown, lucideHash, lucideSearch} from '@ng-icons/lucide';
import {BotCommandsService, isEntityOption, type BotCommand, type BotCommandOption, type BotCommandChoice} from '@core/services/bot-commands.service';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {MessageBoardService} from '@core/services/message-board.service';

@Component({
  selector: 'command-choice-picker',
  imports: [HlmSelectImports, HlmButtonImports, HlmPopoverImports, HlmInputGroupImports, NgIcon, UserDisplay, MediaDisplay, NgTemplateOutlet,
    BrnCombobox, BrnComboboxContent, BrnComboboxInput, BrnComboboxItem, BrnComboboxList, BrnComboboxTrigger],
  providers: [provideIcons({lucideChevronDown, lucideHash, lucideSearch})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block; flex: 1 1 10rem; min-width: 0; width: 10rem; }
    /* Avoid empty line boxes around the trigger's block button. */
    hlm-select-trigger { display: block; }
    .choice-trigger { display: flex; align-items: center; gap: .375rem; width: 100%; height: 1.75rem; padding: 0 .375rem; font-size: .8125rem; text-align: left; }
    .choice-trigger span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .choice-trigger ng-icon { flex-shrink: 0; color: var(--muted-foreground); }
    .choice-trigger-empty { color: var(--muted-foreground); }
    .choice-channel { display: flex; align-items: center; gap: .5rem; min-width: 0; }
    .choice-channel .choice-channel-icon { display: flex; align-items: center; justify-content: center; flex: 0 0 20px; width: 20px; height: 20px; overflow: hidden; border-radius: 2px; }
    .choice-channel-icon media-display { width: 100%; height: 100%; --media-renderer-background: transparent; }
    .choice-channel-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .choice-popup { width: 18rem; max-width: calc(100vw - 2rem); }
    .choice-list { max-height: 12rem; overflow-y: auto; }
    .choice-item { padding: .375rem .5rem; border-radius: .25rem; cursor: pointer; overflow-wrap: anywhere; }
    .choice-item[data-highlighted], .choice-item[aria-selected="true"] { background: var(--accent); color: var(--accent-foreground); }
    .choice-item[data-hidden] { display: none; }
    .choice-status { color: var(--muted-foreground); font-size: .8125rem; }
  `],
  template: `
    @if (dynamic()) {
      <hlm-popover brnCombobox align="start" sideOffset="5" [autoFocus]="'#' + controlId() + '-search'"
        [attachTo]="argumentAnchor() ?? choiceTrigger"
        [value]="value()" (valueChange)="choose($event ?? '')" [disabled]="disabled()"
        [itemToString]="label" [filter]="matchesSearch" [isSingleValuePresent]="hasChoice" [(search)]="search">
        <button #choiceTrigger type="button" brnComboboxTrigger (click)="togglePicker()" class="choice-trigger focus-visible:outline-none"
          [class.choice-trigger-empty]="!value()"
          [id]="controlId()" [attr.aria-label]="option().name" [attr.aria-describedby]="helpId()"
          [attr.aria-required]="option().required" [attr.aria-controls]="picker()?.isExpanded() ? controlId() + '-popup' : null">
          <span>
            @if (option().kind === 'user' && value()) {
              <user-display [userID]="value()" [profilePictureSize]="20" [showUsername]="false"
                [showActivityStatus]="false" [showRoleIcon]="false" [clickable]="false" displayNameSize="text-[.8125rem]" />
            } @else if (option().kind === 'channel' && value()) {
              <ng-container [ngTemplateOutlet]="channelChoice" [ngTemplateOutletContext]="{$implicit: value(), text: label(value())}" />
            } @else { {{ value() ? label(value()) : 'Choose…' }} }
          </span>
          <ng-icon name="lucideChevronDown" size="16" aria-hidden="true" />
        </button>
        <hlm-popover-content *hlmPopoverPortal brnComboboxContent role="dialog" class="choice-popup"
          [id]="controlId() + '-popup'" [attr.aria-label]="'Choose ' + option().name">
          <div hlmInputGroup>
            <span hlmInputGroupAddon><ng-icon name="lucideSearch" aria-hidden="true" size="20" /></span>
            <input hlmInputGroupInput brnComboboxInput type="search" [id]="controlId() + '-search'"
              [attr.aria-label]="'Search ' + option().name" placeholder="Search…" maxlength="128"
              [attr.aria-activedescendant]="picker()?.keyManager?.activeItem?.id() ?? null" (keydown.enter)="closeAfterSelection()" />
          </div>
          @if (loading()) { <span role="status" class="choice-status">Loading choices…</span> }
          @if (error()) {
            <span role="alert" class="choice-status">{{ error() }}</span>
            <button hlmBtn variant="ghost" size="sm" type="button" [disabled]="disabled()" (click)="refresh.update(increment)">Retry choices</button>
          } @else if (!loading() && !picker()?.visibleItems()) {
            <span role="status" class="choice-status">No available choices</span>
          }
          <div brnComboboxList [aria-label]="option().name" class="choice-list">
            @for (choice of choices(); track choice.value) {
              <div brnComboboxItem [value]="key(choice)" class="choice-item" [disabled]="disabled()">
                @if (option().kind === 'user') {
                  <user-display [userID]="key(choice)" [profilePictureSize]="24" [showUsername]="false"
                    [showActivityStatus]="false" [showRoleIcon]="false" [clickable]="false" displayNameSize="text-[.8125rem]" />
                } @else if (option().kind === 'channel') {
                  <ng-container [ngTemplateOutlet]="channelChoice" [ngTemplateOutletContext]="{$implicit: key(choice), text: choice.label}" />
                } @else { {{ choice.label }} }
              </div>
            }
          </div>
        </hlm-popover-content>
      </hlm-popover>
    } @else {
    <hlm-select [itemToString]="label" [value]="value()" [disabled]="disabled()"
      (valueChange)="choose($event ?? '')">
      <hlm-select-trigger [buttonId]="controlId()" size="sm" class="w-full rounded-none border-0 px-1.5 text-[.8125rem] focus-visible:ring-0"
        [aria-describedby]="helpId()" [aria-required]="option().required" [attr.aria-label]="option().name">
        <hlm-select-value placeholder="Choose…" />
      </hlm-select-trigger>
      <hlm-select-content *hlmSelectPortal [id]="controlId() + '-popup'" [aria-label]="option().name">
        @for (choice of choices(); track choice.value) {
          <hlm-select-item [value]="key(choice)">{{ choice.label }}</hlm-select-item>
        }
      </hlm-select-content>
    </hlm-select>
    }
    <ng-template #channelChoice let-id let-text="text">
      <span class="choice-channel">
        <span class="choice-channel-icon" aria-hidden="true">
          @if (channelIcon(id); as icon) {
            <media-display [mediaID]="icon" [channelID]="id" [channelIcon]="true"
              [animate]="false" [interactive]="false" alt="Channel icon" fallbackLabel="" />
          } @else { <ng-icon name="lucideHash" size="20" /> }
        </span>
        <span class="choice-channel-label">{{ text }}</span>
      </span>
    </ng-template>
  `,
})
export class CommandChoicePicker {
  readonly command = input.required<BotCommand>();
  readonly option = input.required<BotCommandOption>();
  readonly channelID = input.required<string>();
  readonly controlId = input.required<string>();
  readonly helpId = input.required<string>();
  readonly argumentAnchor = input<HTMLElement | null>(null);
  readonly value = input('');
  readonly disabled = input(false);
  readonly valueChange = output<string>();
  readonly dynamic = computed(() => isEntityOption(this.option()));
  readonly picker = viewChild<BrnCombobox<string>>(BrnCombobox);
  private readonly userDisplays = viewChildren(UserDisplay);
  readonly matchesSearch = (value: string, search: string) => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return true;
    const profile = this.option().kind === 'user'
      ? this.userDisplays().find(user => user.userID() === value)?.profile() : null;
    return [this.label(value), profile?.displayName, profile?.username].some(text => text?.toLocaleLowerCase().includes(query));
  };
  readonly hasChoice = (value: string | null | undefined) => value !== null && value !== undefined;
  readonly search = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly refresh = signal(0);
  readonly increment = (value: number) => value + 1;
  private readonly rows = signal<BotCommandChoice[]>([]);
  readonly choices = computed(() => this.option().choices ?? this.rows());
  private readonly labels = new Map<string, string>();
  readonly key = (choice: BotCommandChoice) => String(choice.value);
  readonly label = (value: string) => this.choices().find(choice => this.key(choice) === value)?.label ?? this.labels.get(value) ?? 'Choose…';
  private readonly service = inject(BotCommandsService);
  private readonly boards = inject(MessageBoardService);
  readonly channelIcon = (value: string) => {
    const channel = this.boards.boardChannels().find(channel => channel.channelID === value);
    return channel?.stillMediaID ?? channel?.mediaID;
  };
  private generation = 0;

  constructor() {
    effect(onCleanup => {
      const command = this.command(), option = this.option(), channel = this.channelID();
      this.refresh();
      const generation = ++this.generation;
      this.rows.set([]); this.error.set('');
      if (!isEntityOption(option)) return;
      this.loading.set(true);
      const timer = setTimeout(() => void this.load(command, option, channel, generation), 0);
      onCleanup(() => {clearTimeout(timer); this.generation++;});
    });
  }

  choose(value: string): void {
    const choice = this.choices().find(choice => this.key(choice) === value);
    if (value && !choice) return;
    if (choice) this.labels.set(value, choice.label);
    this.valueChange.emit(value);
  }

  togglePicker(): void {
    const picker = this.picker();
    if (picker?.isExpanded()) picker.close();
    else picker?.open();
  }

  closeAfterSelection(): void {
    // The combobox input can reopen synchronously after handling Enter.
    queueMicrotask(() => this.picker()?.close());
  }

  private async load(command: BotCommand, option: BotCommandOption, channel: string, generation: number): Promise<void> {
    this.loading.set(true); this.error.set('');
    try {
      const choices = new Map<string | number, BotCommandChoice>();
      const cursors = new Set<string>();
      let after: string | null = null;
      do {
        const page = await this.service.choices(channel, command, option, '', after);
        if (generation !== this.generation) return;
        for (const choice of page.choices) choices.set(choice.value, choice);
        after = page.next;
        if (after && cursors.has(after)) throw new Error('Repeated choice continuation.');
        if (after) cursors.add(after);
      } while (after);
      this.rows.set([...choices.values()]);
    } catch (caughtError) {reportError(caughtError,'command-choice-picker.component.ts:146');
      if (generation === this.generation) this.error.set('Choices are unavailable. Refresh the command if it has changed.');
    } finally { if (generation === this.generation) this.loading.set(false); }
  }
}
