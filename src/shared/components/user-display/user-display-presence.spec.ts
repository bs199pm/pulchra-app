import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {UserDisplayComponent} from './user-display';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';

it('uses local self presence and releases the remote watch when that account becomes local',async()=>{
 const first='pid_'+'a'.repeat(52),second='pid_'+'b'.repeat(51)+'a';
 const own=signal({userID:first}),release=vi.fn(),retain=vi.fn(()=>release);
 TestBed.configureTestingModule({providers:[provideRouter([]),
  {provide:UserService,useValue:{myUser:own,getUserByID:()=>undefined}},
  {provide:PresenceService,useValue:{statusForUser:()=> 'online'}},
  {provide:AccountPresenceService,useValue:{retain}},
  {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
 ]});
 const fixture=TestBed.createComponent(UserDisplayComponent);
 fixture.componentRef.setInput('showProfilePicture',false);
 fixture.componentRef.setInput('userID',first);await fixture.whenStable();
 expect(retain).not.toHaveBeenCalled();
 fixture.componentRef.setInput('userID',second);await fixture.whenStable();
 expect(retain).toHaveBeenCalledExactlyOnceWith(second);
 own.set({userID:second});await fixture.whenStable();
 expect(release).toHaveBeenCalledOnce();expect(retain).toHaveBeenCalledTimes(1);
 fixture.destroy();
});
