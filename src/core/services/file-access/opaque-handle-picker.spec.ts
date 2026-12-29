import {provideSdkAuthenticationClient} from '@core/services/authentication-client';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {CommandOutcome, CommandRequest, QueryRequest, QueryResult, ResourceId} from '@core/interfaces/app-api';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {FixturePresentationClient} from '@core/services/fixture-client';
import {synthetic} from '@core/services/synthetic';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {MessageBoardService} from '@core/services/message-board.service';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {
  AttachmentPickResult,
  DestinationPickResult,
  TRUSTED_OPAQUE_HANDLE_PICKER,
  TrustedOpaqueHandlePicker,
} from '@core/services/file-access/opaque-handle-picker';

class PickerClient extends FixturePresentationClient {
  readonly commands: CommandRequest[] = [];

  constructor() {
    super();
    this.info.platform_capabilities = [...this.info.platform_capabilities, 'create_content'];
  }

  override async query(request: QueryRequest): Promise<QueryResult> {
    const result = await super.query(request);
    if (result.kind !== 'node_status') return result;
    return {kind: 'node_status', args: {value: {
      ...result.args.value,
      rows: result.args.value.rows.filter((row) => row.state !== 'governance_fork'),
    }}};
  }

  override async command(request: CommandRequest): Promise<CommandOutcome> {
    this.commands.push(request);
    if (request.command.kind === 'begin_confirmation') {
      return {kind: 'confirmation_required', args: {challenge: {
        confirmation_id: synthetic('confirmation_picker'),
        action: request.command.args.action,
        bound_revision: synthetic('1'),
        expires_at_tick: synthetic('2'),
      }}};
    }
    return {kind: 'accepted', args: {receipt: {
      operation_id: synthetic('op_picker'), phase: 'queued', accepted_revision: synthetic('1'),
    }}};
  }
}

class FakeTrustedPicker implements TrustedOpaqueHandlePicker {
  readonly file=new File(['Hello world!'],'file.txt',{type:'text/plain'});
  attachment: AttachmentPickResult = {
    kind: 'selected', sourceFile:this.file,displayName:this.file.name,mediaType:this.file.type,declaredSize: synthetic('12'),
  };
  destination: DestinationPickResult = {kind: 'selected', handle: synthetic('file_picker-backup')};
  throwAttachment = false;

  async pickAttachment(): Promise<AttachmentPickResult> {
    if (this.throwAttachment) throw new Error('picker failed');
    return this.attachment;
  }

  async pickAttachments() { return [{displayName: 'file', upload: async () => this.pickAttachment()}]; }

  async pickBackupDestination(): Promise<DestinationPickResult> {
    return this.destination;
  }
}

describe('trusted opaque-handle picker presentation port', () => {
  let client: PickerClient;
  let picker: FakeTrustedPicker;

  beforeEach(() => {
    TestBed.configureTestingModule({providers: [
      ...provideSdkAuthenticationClient(),
      provideRouter([]),
      PickerClient,
      FakeTrustedPicker,
      {provide: PULCHRA_APP_CLIENT, useExisting: PickerClient},
      {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useExisting: FakeTrustedPicker},
      {provide: PrototypeCoordinator, useValue: {
        activeCommunity: signal(null), communities: signal([]),
        profile: signal({
          identity_id:'owner',network_id:'community',device_id:'device',
          community_name: 'Picker community',
          default_channel_id: `resource_${'a'.repeat(64)}`,
        }).asReadonly(),
        isAuthenticated: signal(true).asReadonly(),
        communityRealtime: signal([]).asReadonly(),
        initialize: async () => undefined,
        refreshCommunityRealtime: async () => undefined,
      }},
    ]});
    client = TestBed.inject(PickerClient);
    picker = TestBed.inject(FakeTrustedPicker);
  });

  it('passes the selected file to the board importer without emitting a legacy command', async () => {
    const fixture = await createComposer();
    findButton(fixture.nativeElement, 'Add files').click();
    await fixture.whenStable();
    expect(TestBed.inject(MessageBoardService).importAttachment).toHaveBeenCalledExactlyOnceWith(
      picker.file,'12','file.txt','text/plain','channel05_picker',expect.any(AbortSignal),expect.any(Function),expect.any(Function),false,
    );
    expect(client.commands).toEqual([]);
  });

  it('renders cancel, unavailable, and error outcomes without emitting a command', async () => {
    const fixture = await createComposer();
    const button = findButton(fixture.nativeElement, 'Add files');

    picker.attachment = {kind: 'cancelled'};
    button.click();
    await fixture.whenStable();
    expect(client.commands).toEqual([]);

    picker.attachment = {kind: 'unavailable'};
    button.click();
    await fixture.whenStable();
    expect(client.commands).toEqual([]);

    picker.throwAttachment = true;
    button.click();
    await fixture.whenStable();
    expect(client.commands).toEqual([]);
  });

  it('does not expose or invoke the picker when message creation is restricted', async () => {
    const pick = vi.spyOn(picker, 'pickAttachment');
    const fixture = await createComposer(false);
    expect(fixture.nativeElement.querySelector('[aria-label="Add files"]')).toBeNull();
    await fixture.componentInstance.addAttachment();
    expect(pick).not.toHaveBeenCalled();
    expect(client.commands).toEqual([]);
  });

  async function createComposer(canSend = true) {
    const boards = TestBed.inject(MessageBoardService);
    vi.spyOn(boards.ui,'unlocked').mockReturnValue(true);
    vi.spyOn(boards,'canShareMedia').mockReturnValue(canSend);
    vi.spyOn(boards, 'canSendMessages').mockReturnValue(canSend);
    vi.spyOn(boards, 'supportsRichMessages').mockReturnValue(true);
    vi.spyOn(boards, 'importAttachment').mockResolvedValue(null);
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', synthetic<ResourceId>('channel05_picker'));
    await fixture.whenStable();
    return fixture;
  }
});

function findButton(root: HTMLElement, copy: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(copy) || item.getAttribute('aria-label') === copy,
  );
  if (button === undefined) throw new Error(`Missing button: ${copy}`);
  return button;
}
