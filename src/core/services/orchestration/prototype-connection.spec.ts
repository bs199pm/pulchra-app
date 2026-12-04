import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {PROTOTYPE_CLIENT, type PrototypeNodeStatus, type PrototypeProfileState} from '@core/interfaces/prototype-api';
import {PrototypeConnection} from './prototype-connection';

const connected:PrototypeNodeStatus={phase:'authenticated',last_error:null,server:{url:'https://server.example',network_id:null,identity_id:'identity',device_id:'device'}};
function setup(){
  let resolve!:(value:PrototypeNodeStatus)=>void,reject!:(error:Error)=>void;
  const result=new Promise<PrototypeNodeStatus>((yes,no)=>{resolve=yes;reject=no;});
  const client={connect:vi.fn((_signal?:AbortSignal)=>result)};
  TestBed.configureTestingModule({providers:[{provide:PROTOTYPE_CLIENT,useValue:client}]});
  const profile=signal<PrototypeProfileState|null>(null);
  const connection=TestBed.runInInjectionContext(()=>new PrototypeConnection(profile,signal([])));
  return {connection,client,resolve,reject,profile};
}
describe('central connection orchestration',()=>{
  it('allows community creation for an authenticated central account without peer bootstrap',async()=>{
    const {connection,profile,resolve}=setup();
    profile.set({state:'ready',disposable:false,community_name:null,network_id:null,identity_id:null,device_id:null,default_channel_id:null});
    expect(connection.canCreateOffer()).toBe(false);
    const pending=connection.connect();resolve(connected);await pending;
    expect(connection.canCreateOffer()).toBe(true);
    profile.set({...profile()!,state:'locked'});
    expect(connection.canCreateOffer()).toBe(false);
  });
  it('shares one explicit server request without starting a peer worker',async()=>{
    const {connection,client,resolve}=setup();
    const first=connection.connect(),second=connection.connect();
    expect(first).toBe(second);expect(client.connect).toHaveBeenCalledOnce();
    expect(connection.automaticConnectionState()).toBe('looking');
    resolve(connected);await first;
    expect(connection.isAuthenticated()).toBe(true);expect(connection.error()).toBeNull();
    connection.startAutomaticConnection();
    expect(client.connect).toHaveBeenCalledOnce();
  });
  it('cancels renderer work and ignores a late receipt after clearing',async()=>{
    const {connection,client,resolve}=setup();const pending=connection.connect();
    const signal=client.connect.mock.calls[0][0]!;connection.clear();
    expect(signal.aborted).toBe(true);resolve(connected);await pending;
    expect(connection.nodeState()).toBeNull();expect(connection.automaticConnectionState()).toBe('idle');
    expect(connection.error()).toBeNull();
  });
  it('keeps rejection explicit and permits a user retry without a timer',async()=>{
    const {connection,client,reject}=setup();const pending=connection.connect();
    reject(Error('Denied'));await pending;
    expect(connection.error()).toContain('could not authenticate');expect(client.connect).toHaveBeenCalledOnce();
    client.connect.mockResolvedValue(connected);await connection.connect();
    expect(connection.isAuthenticated()).toBe(true);expect(client.connect).toHaveBeenCalledTimes(2);
    client.connect.mockRejectedValue(Error('Server unavailable'));await connection.connect();
    expect(connection.isAuthenticated()).toBe(false);expect(connection.error()).toBeTruthy();
  });
  it('does not promote a locked host to an authenticated server session',async()=>{
    const {connection,resolve}=setup();const pending=connection.connect();
    resolve({phase:'locked',last_error:null});await pending;
    expect(connection.isAuthenticated()).toBe(false);expect(connection.automaticConnectionState()).toBe('attention');
  });
});
