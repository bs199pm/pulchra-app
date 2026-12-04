import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ApiService} from './api.service';
import {PermissionService} from './permission.service';
import {LoginService} from './login.service';

describe('Profile permissions after account session changes', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('reloads permissions for a restored session and ignores a late previous response', async () => {
    let token = 'account:1';
    let completePrevious!: (value: unknown) => void;
    const previous = new Promise<unknown>(resolve => { completePrevious = resolve; });
    const sessionChanged = new Subject<void>();
    const get = vi.fn().mockReturnValueOnce(previous).mockResolvedValue({
      permissions: ['message.create'], roles: [], policyRevision: 'restored',
    });
    TestBed.configureTestingModule({providers: [{provide: LoginService, useValue: {authenticated:()=>true,authStateChanges:new Subject<boolean>()}}, {provide: ApiService, useValue: {
      get, sessionChanged, sessionToken: () => token,
    }}]});
    const service = TestBed.inject(PermissionService);
    const oldLoad = service.load();
    token = 'account:2';
    sessionChanged.next();
    await service.load();
    expect(service.can('message.create')).toBe(true);
    completePrevious({permissions: [], roles: [], policyRevision: 'previous'});
    await oldLoad;
    expect(service.can('message.create')).toBe(true);
    expect(service.policyRevision()).toBe('restored');
    expect(get).toHaveBeenCalledTimes(2);
  });
  it('does not request capabilities while shielded and reloads after authentication restores', async () => {
    let authenticated = false;
    const authStateChanges = new Subject<boolean>(), sessionChanged = new Subject<void>();
    const get = vi.fn().mockResolvedValue({permissions:['message.create'],roles:[],policyRevision:'current'});
    TestBed.configureTestingModule({providers:[
      {provide:LoginService,useValue:{authenticated:()=>authenticated,authStateChanges}},
      {provide:ApiService,useValue:{get,sessionChanged,sessionToken:()=> 'account:1'}},
    ]});
    const service=TestBed.inject(PermissionService);
    sessionChanged.next();
    authStateChanges.next(true);
    expect(get).not.toHaveBeenCalled();
    await service.load();
    expect(get).not.toHaveBeenCalled();
    authenticated=true;authStateChanges.next(true);
    await service.load();
    expect(service.can('message.create')).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
    authenticated=false;authStateChanges.next(false);
    expect(service.can('message.create')).toBe(false);
  });

});
