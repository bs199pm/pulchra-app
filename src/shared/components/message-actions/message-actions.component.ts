import {ChangeDetectionStrategy, Component, input, output, signal, TemplateRef} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideCopy, lucideEllipsis, lucideFlag, lucideForward, lucidePencil, lucidePin, lucideReply, lucideSmilePlus, lucideTrash2} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {ClickPopoverDirective, OverlayRef, type OverlayTemplateContext} from '../../overlay';

/** Callers supply permissions and execute message operations. */
@Component({
  selector: 'message-actions',
  imports: [NgIcon, HlmButtonImports, HlmDropdownMenuImports, HlmTooltipImports, ClickPopoverDirective],
  providers: [provideIcons({lucideCopy, lucideEllipsis, lucideFlag, lucideForward, lucidePencil, lucidePin, lucideReply, lucideSmilePlus, lucideTrash2})],
  templateUrl: './message-actions.component.html',
  styleUrl: './message-actions.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.actions-open]': 'emojiOpen() || menuOpen()',
    '[class.floating]': 'floating()',
    'aria-label': 'Message actions',
    'role': 'group',
  },
})
export class MessageActions {
  readonly emojiPicker = input.required<TemplateRef<OverlayTemplateContext>>();
  readonly overlayParent = input<OverlayRef<unknown>>();
  readonly floating = input(false);
  readonly canReact = input(false);
  readonly canEdit = input(false);
  readonly canReply = input(false);
  readonly canForward = input(false);
  readonly canPin = input(false);
  readonly canViewInChannel = input(false);
  readonly viewInChannelRequested = output<void>();
  readonly canDelete = input(false);
  readonly canReport = input(false);
  readonly canCopy = input(false);
  readonly disabled = input(false);
  readonly pinDisabled = input(false);
  readonly deleteDisabled = input(false);
  readonly pinned = input(false);
  readonly editRequested = output<void>();
  readonly replyRequested = output<MouseEvent>();
  readonly forwardRequested = output<void>();
  readonly copyRequested = output<void>();
  readonly pinRequested = output<void>();
  readonly deleteRequested = output<void>();
  readonly reportRequested = output<void>();
  readonly emojiOpen = signal(false);
  readonly menuOpen = signal(false);
}
