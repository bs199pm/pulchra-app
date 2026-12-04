import {effect, inject, Injectable} from '@angular/core';
import {CommunityAdminClient} from './community-admin-client';
import {CommunityCapabilitiesClient, type ManagementCapabilities} from './community-capabilities-client';
import {CommunityAccessEvents} from './community-access-events';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {accountTransition} from './standard-library-bridge';
import type {CommunityRoleResult} from '../interfaces/community-admin-api';

/** Shared presentation reads; native operations still authorize every action. */
@Injectable({providedIn:'root'})
export class CommunityPermissionSnapshot {
  private readonly admin=inject(CommunityAdminClient);
  private readonly capabilities=inject(CommunityCapabilitiesClient);
  private readonly events=inject(CommunityAccessEvents);
  private readonly prototype=inject(PrototypeCoordinator);
  private readonly ui=inject(UiCoordinator);
  private scope='';
  private rolesRead?:Promise<CommunityRoleResult>;
  private capabilitiesRead?:Promise<ManagementCapabilities>;

  constructor() {
    effect(()=>{if(!this.ui.unlocked() || this.ui.changingCommunity?.())this.clear();});
  }
  private clear():void {this.scope='';this.rolesRead=undefined;this.capabilitiesRead=undefined;}
  private select(community:string):boolean {
    if(!this.ui.unlocked() || this.ui.changingCommunity?.()){this.clear();return false;}
    const profile=this.prototype.profile();
    const scope=JSON.stringify([accountTransition,community,profile?.identity_id,profile?.device_id,
      profile?.network_id,this.ui.unlockReceipt?.(),this.events.revision]);
    if(scope!==this.scope){this.clear();this.scope=scope;}
    return true;
  }
  roles(community:string):Promise<CommunityRoleResult> {
    if(!this.select(community))return Promise.resolve({kind:'error',code:'unavailable'});
    if(!this.rolesRead){
      const read=this.admin.roles(community,{kind:'list_roles'});
      this.rolesRead=read;
      void read.then(result=>{if(result.kind!=='roles' && this.rolesRead===read)this.rolesRead=undefined;},
        ()=>{if(this.rolesRead===read)this.rolesRead=undefined;});
    }
    return this.rolesRead;
  }
  readCapabilities(community:string):Promise<ManagementCapabilities> {
    if(!this.select(community))return Promise.resolve({kind:'error',code:'unavailable'});
    if(!this.capabilitiesRead){
      const read=this.capabilities.read(community);
      this.capabilitiesRead=read;
      void read.then(result=>{if(result.kind!=='capabilities' && this.capabilitiesRead===read)this.capabilitiesRead=undefined;},
        ()=>{if(this.capabilitiesRead===read)this.capabilitiesRead=undefined;});
    }
    return this.capabilitiesRead;
  }
}
