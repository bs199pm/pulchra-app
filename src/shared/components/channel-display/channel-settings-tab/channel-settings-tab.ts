import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  signal
} from '@angular/core';

import type { DMType } from '@core/services/channel.service';
import { GoogleIconComponent } from '../../google-icon/google-icon';
import { MediaDisplayComponent } from '../../media-display/media-display';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';

import { ChannelPermissionsEditorComponent } from '../channel-permissions-editor/channel-permissions-editor';

export type DirectMessageSettingsAction = 'ignore' | 'leave';
export type ChannelSettingsSection = 'general' | 'access' | 'conversation';

@Component({
  selector: 'channel-settings-tab',
  templateUrl: './channel-settings-tab.html',
  styleUrl: './channel-settings-tab.css',
  imports: [
    GoogleIconComponent,
    MediaDisplayComponent,
    ChannelPermissionsEditorComponent,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSpinnerImports,
    HlmSwitchImports,
    HlmTabsImports,
    HlmTextareaImports,
  ],
})
export class ChannelSettingsTabComponent implements OnChanges {
  @Input() channelSelected = false;
  @Input() channelID?: string;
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
  @Output() readonly settingsSubmit = new EventEmitter<Event>();
  @Output() readonly channelDelete = new EventEmitter<void>();
  @Output() readonly directMessageIgnore = new EventEmitter<void>();
  @Output() readonly groupDirectMessageLeave = new EventEmitter<void>();

  readonly activeSection = signal<ChannelSettingsSection>('general');

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['channelID'] || changes['channelSelected']) {
      this.activeSection.set(this.firstAvailableSection());
      return;
    }
    if (!this.sectionAvailable(this.activeSection())) {
      this.activeSection.set(this.firstAvailableSection());
    }
  }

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

  activateSection(section: string): void {
    if (this.sectionAvailable(section)) {
      this.activeSection.set(section);
    }
  }

  private firstAvailableSection(): ChannelSettingsSection {
    if (this.generalAvailable()) {
      return 'general';
    }
    if (this.accessAvailable()) {
      return 'access';
    }
    if (this.conversationAvailable()) {
      return 'conversation';
    }
    return 'general';
  }

  private sectionAvailable(section: string): section is ChannelSettingsSection {
    return (section === 'general' && this.generalAvailable())
      || (section === 'access' && this.accessAvailable())
      || (section === 'conversation' && this.conversationAvailable());
  }
}
