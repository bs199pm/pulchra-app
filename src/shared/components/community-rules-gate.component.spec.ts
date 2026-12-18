import {computed, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {vi} from 'vitest';
import {CommunityRules, CommunityRulesService, RulesResult} from '@core/services/community-rules.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {CommunityRulesGateComponent} from './community-rules-gate.component';

const published:CommunityRules={kind:'rules',revision:'ab'.repeat(32),enabled:true,markdown:'Please **be kind**.',accepted:false,can_manage:false,policy_revision:'1',published_at_ms:'1790784000000'};
const dialog=()=>document.querySelector<HTMLElement>('[role="dialog"]')!;
function setup(initial:RulesResult|null) {
  const result=signal(initial),refresh=vi.fn(),accept=vi.fn().mockResolvedValue({kind:'error',code:'conflict'});
  TestBed.configureTestingModule({providers:[provideRouter([]),
    {provide:PrototypeCoordinator,useValue:{activeCommunity:signal({community_id:'one',community_name:'Test Community',banner_url:null,avatar_url:null})}},
    {provide:CommunityRulesService,useValue:{result,rules:computed(()=>{const r=result();return r?.kind==='rules'?r:null;}),refresh,accept}},
  ]});
  return {fixture:TestBed.createComponent(CommunityRulesGateComponent),result,refresh,accept};
}
describe('Community rules dialog',()=>{
  it('uses the branded dialog and prevents dismissal while acceptance is required',async()=>{
    const {fixture,result,accept}=setup(published);await fixture.whenStable();
    expect(dialog().querySelector('community-card')?.textContent).toContain('Test Community');
    expect(dialog().querySelector('strong')?.textContent).toBe('be kind');
    expect(dialog().querySelector('time')?.getAttribute('datetime')).toBe('2026-09-30T16:00:00.000Z');
    expect(dialog().querySelector('time')?.textContent).toBe(
      new Date(Number(published.published_at_ms)).toLocaleDateString('en-US', {dateStyle: 'medium'}));
    expect(dialog().querySelector('[hlmDialogClose]')).toBeNull();
    dialog().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));
    document.querySelector('.cdk-overlay-backdrop')?.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    await fixture.whenStable();expect(dialog()).not.toBeNull();
    expect(dialog().querySelector('a')?.getAttribute('href')).toBe('/community-hub');
    const button=()=>Array.from(dialog().querySelectorAll('button')).find(b=>b.textContent?.includes('I accept'))!;
    button().click();await fixture.whenStable();expect(accept).toHaveBeenCalledWith(published.revision);
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('rules changed');
    result.set({...published,revision:'cd'.repeat(32),markdown:'Updated rules'});await fixture.whenStable();
    expect(dialog().textContent).toContain('Updated rules');button().click();await fixture.whenStable();
    expect(accept).toHaveBeenLastCalledWith('cd'.repeat(32));fixture.destroy();
  });
  it('keeps a failed rules refresh recoverable without opening an acceptance dialog',async()=>{
    const {fixture,result,refresh}=setup(null);await fixture.whenStable();
    expect(dialog()).toBeNull();
    expect(document.querySelector('.cdk-overlay-backdrop')).toBeNull();
    result.set({kind:'error',code:'unavailable'});await fixture.whenStable();
    expect(dialog()).toBeNull();
    const root:HTMLElement=fixture.nativeElement;
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('could not be opened');
    root.querySelector('button')!.click();
    expect(refresh).toHaveBeenCalledOnce();
    result.set({...published,accepted:true});await fixture.whenStable();
    expect(dialog()).toBeNull();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    result.set(published);await fixture.whenStable();
    expect(dialog().textContent).toContain('I accept the rules & terms');
    fixture.destroy();
  });
});
