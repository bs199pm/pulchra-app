import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {UiCoordinator,UI_HOST} from './ui-coordinator';
import {SessionService} from '../session.service';
import {ViewStore} from '../view-store';
import {CallRuntimeService} from '../call-runtime.service';
import {PULCHRA_APP_CLIENT} from '../client-port';
import {invalidateAccountWork} from '../standard-library-bridge';
const host={device:{list:vi.fn()}};
const query={kind:'administration' as const,args:{view:'devices' as const,page:{cursor:null,limit:100}}};
async function setup(){
 host.device.list.mockReset();
 const client={query:vi.fn()};
 TestBed.configureTestingModule({providers:[
  {provide:PULCHRA_APP_CLIENT,useValue:client},
  {provide:UI_HOST,useValue:()=>host},
  {provide:SessionService,useValue:{invalidate:vi.fn()}},
  {provide:CallRuntimeService,useValue:{}},
  {provide:ViewStore,useValue:{lock:signal({phase:'unlocked'}),sensitiveActionsPaused:signal(false),load:async()=>true,clearSensitiveForLocalLockRequest:vi.fn()}},
 ]});
 const ui=TestBed.inject(UiCoordinator);await ui.initialize();return {ui,client};
}
describe('central device administration',()=>{
 it('shows active and revoked metadata without certificates or a legacy query',async()=>{
  const {ui,client}=await setup();host.device.list.mockResolvedValue({devices:[{deviceId:'dev_active',active:true,certificate:'private-display-sentinel'},{deviceId:'dev_revoked',active:false,certificate:'private-display-sentinel'}]});
  await ui.query(query,'Administration');
  expect(ui.resultRows().map(row=>row.title)).toEqual(['dev_active (Active)','dev_revoked (Revoked)']);
  expect(JSON.stringify(ui.resultRows())).not.toContain('private-display-sentinel');expect(client.query).not.toHaveBeenCalled();
 });
 it.each(['account','shield'])('discards a late device response after a %s transition',async transition=>{
  const {ui}=await setup();let finish!:(value:unknown)=>void;
  host.device.list.mockImplementation(()=>new Promise(resolve=>finish=resolve));
  const pending=ui.query(query,'Administration');
  if(transition==='account')invalidateAccountWork();else ui.shieldImmediately();
  finish({devices:[{deviceId:'dev_old',active:true,certificate:'certificate'}]});await pending;
  expect(ui.resultRows()).toEqual([]);expect(ui.resultTitle()).toBeNull();
 });
});
