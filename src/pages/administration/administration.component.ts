import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import {CentralHostError,newRequestId} from '@pulchra/standard-library/browser';
import {ChangeDetectionStrategy, Component, inject, OnInit, signal, effect, DestroyRef} from '@angular/core';
import {FormField, form, maxLength, required, submit} from '@angular/forms/signals';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCardImports} from '@spartan-ng/helm/card';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmNativeSelectImports} from '@spartan-ng/helm/native-select';
import {
  AdministrationView,
  ResourceId,
  SafeLabel,
} from '@core/interfaces/app-api';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {StateRow} from '@shared/components/state-row/state-row.component';

@Component({
  selector: 'app-administration',
  imports: [
    FormField,
    StateRow,
    HlmAlertImports,
    HlmButtonImports,
    HlmCardImports,
    HlmInputImports,
    HlmNativeSelectImports,
  ],
  templateUrl: './administration.component.html',
  styleUrl: './administration.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Administration implements OnInit {
  protected readonly ui = inject(UiCoordinator);
  protected readonly model = signal({
    view: 'invitations' as AdministrationView,
    invitationLabel: '',
    invitationId: '',
    deviceId: '',
  });
  protected readonly adminForm = form(this.model, (path) => {
    required(path.invitationLabel); maxLength(path.invitationLabel, 128);
    required(path.invitationId); maxLength(path.invitationId, 96);
    required(path.deviceId); maxLength(path.deviceId, 96);
  });

  ngOnInit(): void {
    void this.ui.initialize();
  }

  protected loadView(): void {
    void this.ui.query({kind: 'administration', args: {view: this.model().view, page: firstPage()}}, 'Administration');
  }

  protected createInvitation(): void {
    submit(this.adminForm.invitationLabel, async () => {
      await this.ui.issue({kind: 'create_invitation', args: {label: this.model().invitationLabel as SafeLabel}});
    });
  }

  protected acceptInvitation(): void {
    submit(this.adminForm.invitationId, async () => {
      await this.ui.issue({kind: 'accept_invitation', args: {invitation: resource(this.model().invitationId)}});
    });
  }

  protected readonly pairingBusy=signal(false);
  protected readonly pairingError=signal<string|null>(null);
  private pairingEpoch=0;
  private readonly confirm=injectConfirmation();
  protected readonly revocationStatus=signal<string|null>(null);
  private pendingRevocation:{requestId:string;deviceId:string;revision:number}|null=null;

  constructor(){
    effect(()=>{if(!this.ui.unlocked()){this.pairingEpoch++;this.pendingRevocation=null;this.revocationStatus.set(null);this.pairingBusy.set(false);this.pairingError.set(null);}});
    inject(DestroyRef).onDestroy(()=>{this.pairingEpoch++;});
  }

  protected revokeDevice(): void {
    submit(this.adminForm.deviceId, async () => {
      if(this.pairingBusy()||!this.ui.unlocked())return;
      const epoch=this.pairingEpoch,deviceId=this.model().deviceId.trim();
      const current=()=>epoch===this.pairingEpoch&&this.ui.unlocked();
      this.pairingBusy.set(true);this.pairingError.set(null);this.revocationStatus.set(null);
      try{
        if(!/^pdev_[a-z2-7]{51}[aq]$/.test(deviceId))throw new Error('Invalid device identifier');
        let input=this.pendingRevocation?.deviceId===deviceId?this.pendingRevocation:null;
        if(!input){
          const page=await centralHost().device.list();if(!current())return;
          const target=page.devices.find(row=>row.deviceId===deviceId);
          if(!target)throw new Error('Device not found');
          if(!target.active){this.revocationStatus.set('Device already revoked.');return;}
          const revision=Number(page.revision);
          if(!Number.isSafeInteger(revision)||revision<1||String(revision)!==page.revision)throw new Error('Invalid device revision');
          input={requestId:newRequestId(),deviceId,revision};
        }
        if(!await this.confirm(`Revoke device ${deviceId} at account revision ${input.revision}? Its server access will end.`,{title:'Revoke device?',action:'Revoke device',destructive:true})||!current())return;
        this.pendingRevocation=input;
        await centralHost().device.revoke(input);if(!current())return;
        this.pendingRevocation=null;this.revocationStatus.set('Device revoked.');
        await this.ui.query({kind:'administration',args:{view:'devices',page:firstPage()}},'Administration');
      }catch(error){
        if(!current())return;
        if(error instanceof CentralHostError&&error.code==='rejected'){
          this.pendingRevocation=null;this.pairingError.set('Device authority changed or permission was denied. Refresh the device list before trying again.');
        }else this.pairingError.set('Revocation could not be confirmed. Retry to check the same request.');
      }finally{if(current())this.pairingBusy.set(false);}
    });
  }



}

function firstPage() {
  return {cursor: null, limit: 100} as const;
}

function resource(value: string): ResourceId {
  return value as ResourceId;
}
