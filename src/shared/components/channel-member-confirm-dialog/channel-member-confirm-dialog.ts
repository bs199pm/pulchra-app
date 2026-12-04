import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {AccountSecurityService} from '@core/services/account-security.service';
import {ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import { Component, computed, inject, DestroyRef, signal } from '@angular/core';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';

import type { UserID } from '@core/services/user.service';
import { OVERLAY_DATA, OVERLAY_REF, type OverlayRef } from '../../overlay';
import { UserDisplayComponent } from '../user-display/user-display';

export type ChannelMemberConfirmAction = 'kick' | 'transfer';

export interface ChannelMemberConfirmDialogData {
  action: ChannelMemberConfirmAction;
  userID: UserID;
  channelID?: string;
}

@Component({
  selector: 'channel-member-confirm-dialog',
  templateUrl: './channel-member-confirm-dialog.html',
  styleUrl: './channel-member-confirm-dialog.css',
  imports: [
    UserDisplayComponent, ReactiveFormsModule, HlmInputImports,
    HlmAlertImports,
    HlmButtonImports,
  ],
})
export class ChannelMemberConfirmDialogComponent {
  private readonly overlayRef = inject(OVERLAY_REF) as OverlayRef<boolean>;
  readonly data = inject(OVERLAY_DATA) as ChannelMemberConfirmDialogData;
  private readonly security=inject(AccountSecurityService);
  private readonly api=inject(ApiService);
  private readonly channels=inject(ChannelService);
  private readonly destroyRef=inject(DestroyRef);
  private readonly session=this.api.sessionToken();
  readonly password=new FormControl('',{nonNullable:true});
  readonly code=new FormControl('',{nonNullable:true});
  readonly busy=signal(false);
  readonly ready=signal(false);
  readonly mfa=signal(false);
  readonly error=signal('');
  private pending?:Parameters<ReturnType<typeof centralHost>['community']['transfer']>[0];
  readonly canConfirm=computed(()=>this.data.action==='kick'||this.ready()&&!this.busy());
  constructor(){
    this.destroyRef.onDestroy(()=>this.clear());
    this.api.sessionChanged.pipe(takeUntilDestroyed()).subscribe(()=>{this.clear();this.overlayRef.close(false);});
    if(this.data.action==='transfer')void this.security.status().then(status=>{if(!this.destroyRef.destroyed&&this.session===this.api.sessionToken()){this.mfa.set(status.mfa_enabled);this.ready.set(true);}}).catch(()=>{if(!this.destroyRef.destroyed)this.error.set('Security settings could not load. Close and try again.');});
  }
  private current():void{if(this.destroyRef.destroyed||this.session!==this.api.sessionToken())throw new Error('The account session changed.');}
  private clear():void{this.password.reset();this.code.reset();this.pending=undefined;}


  readonly title = computed(() =>
    this.data.action === 'kick' ? 'Kick user from channel?' : 'Transfer channel ownership?'
  );
  readonly description = computed(() =>
    this.data.action === 'kick'
      ? 'This user will immediately lose access to the channel and its messages.'
      : 'This user will become the channel owner and receive access to all channel history. '
        + 'You will remain a member but lose management access.'
  );
  readonly confirmLabel = computed(() =>
    this.data.action === 'kick' ? 'Kick user' : 'Transfer ownership'
  );

  cancel(): void {
    if(this.busy())return;
    this.clear();this.overlayRef.close(false);
  }

  async confirm(): Promise<void> {
    if(this.data.action==='kick'){this.overlayRef.close(true);return;}
    if(!this.ready()||this.busy()||!this.data.channelID)return;
    if(!this.pending&&(!this.password.value||this.mfa()&&!/^\d{6}$/.test(this.code.value))){this.error.set('Enter your current password and authentication code when required.');return;}
    this.busy.set(true);this.error.set('');
    try{
      this.current();const host=centralHost(),scope=this.data.channelID;
      if(!this.pending){
        await host.message.sync(scope);this.current();
        const state=await host.conversation.state(scope);this.current();
        const revision=Number(state.revision);if(state.kind!=='group'||!Number.isSafeInteger(revision)||revision<1||String(revision)!==state.revision)throw Error('Invalid group revision');
        const authorization=await this.security.authorize(this.password.value,this.mfa()?this.code.value:null,'transfer-ownership',{scopeId:scope,identityId:this.data.userID,revision});this.current();
        this.pending={requestId:newRequestId(),scopeId:scope,identityId:this.data.userID,revision,authorization};
      }
      const receipt=await host.community.transfer(this.pending);this.current();
      if(receipt.revision!==String(this.pending.revision+1))throw Error('Invalid transfer receipt');
      await this.channels.loadChannelByID(scope,{force:true});this.current();
      this.clear();this.overlayRef.close(true);
    }catch{if(!this.destroyRef.destroyed&&this.session===this.api.sessionToken())this.error.set(this.pending?'Ownership transfer could not be confirmed. Try again to check the same transfer.':'Identity verification or ownership transfer failed. Check your credentials and try again.');}
    finally{this.password.reset();this.code.reset();if(!this.destroyRef.destroyed)this.busy.set(false);}
  }
}
