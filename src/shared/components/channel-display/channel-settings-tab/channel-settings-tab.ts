import {
  Component,
  EventEmitter,
  Input,
  Output
} from '@angular/core';

import type { DMType } from '@core/services/channel.service';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideUserRound, lucideUsersRound, lucideUpload, lucideTrash2 } from '@ng-icons/lucide';
import { UserDisplayComponent } from '../../user-display/user-display';
import type { UserID } from '@core/services/user.service';
import { MediaDisplayComponent } from '../../media-display/media-display';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';

import { ChannelPermissionsEditorComponent } from '../channel-permissions-editor/channel-permissions-editor';

export type DirectMessageSettingsAction = 'ignore' | 'leave';

@Component({
  selector: 'channel-settings-tab',
  templateUrl: './channel-settings-tab.html',
  styleUrls: ['./channel-settings-tab.component.scss', './channel-settings-tab.css'],
  providers: [provideIcons({lucideChevronRight, lucideUserRound, lucideUsersRound, lucideUpload, lucideTrash2})],
  imports: [
    NgIcon,
    UserDisplayComponent,
    MediaDisplayComponent,
    ChannelPermissionsEditorComponent,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSpinnerImports,
    HlmSwitchImports,
    HlmTextareaImports,
  ],
})
export class ChannelSettingsTabComponent {
  @Input() channelSelected = false;
  @Input() channelID?: string;
  @Input() peerUserID?: UserID;
  @Input() board = false;
  @Input() permissionsEditable = false;
  @Input() editable = false;
  @Input() deletable = false;
  @Input() channelIconMediaID?: string;
  @Input() channelIconPreviewUrl?: string;
  @Input() hasChannelIcon = false;
  @Input() iconEditable = true;
  @Input() name = '';
  @Input() nameEditable = true;
  @Input() description = '';
  @Input() descriptionEditable = true;
  @Input() descriptionMaxLength = 0;
  @Input() callingEnabled = false;
  @Input() callingEditable = true;
  @Input() anonymousMode = false;
  @Input() anonymousModeEditable = true;
  @Input() nsfw = false;
  @Input() nsfwEditable = false;
  @Input() busy = false;
  @Input() saving = false;
  @Input() deleting = false;
  @Input() hasChanges = false;
  @Input() error?: string;
  @Input() notice?: string;
  @Input() directMessageType?: DMType;
  @Input() directMessageAction?: DirectMessageSettingsAction;
  @Input() directMessageActionError?: string;

  @Output() readonly iconSelect = new EventEmitter<void>();
  @Output() readonly iconRemove = new EventEmitter<void>();
  @Output() readonly nameChange = new EventEmitter<string>();
  @Output() readonly descriptionChange = new EventEmitter<string>();
  @Output() readonly callingEnabledChange = new EventEmitter<boolean>();
  @Output() readonly anonymousModeChange = new EventEmitter<boolean>();
  @Output() readonly nsfwChange = new EventEmitter<boolean>();
  @Output() readonly discardChanges = new EventEmitter<void>();
  @Output() readonly settingsSubmit = new EventEmitter<Event>();
  @Output() readonly channelDelete = new EventEmitter<void>();
  @Output() readonly directMessageIgnore = new EventEmitter<void>();
  @Output() readonly groupDirectMessageLeave = new EventEmitter<void>();

  generalAvailable(): boolean {
    return this.editable || this.deletable;
  }

  accessAvailable(): boolean {
    return this.board && this.permissionsEditable && !!this.channelID;
  }

  conversationAvailable(): boolean {
    return !!this.directMessageType;
  }

  settingsAvailable(): boolean {
    return this.generalAvailable() || this.accessAvailable() || this.conversationAvailable();
  }
}
