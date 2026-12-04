import {TestBed} from '@angular/core/testing';
import {AccountSecurityService} from '@core/services/account-security.service';
import {CommunityOwnershipService} from '@core/services/community-ownership.service';
import {OwnershipTransferDialog} from './ownership-transfer-dialog';

describe('Ownership transfer confirmation', () => {
  const ownership = {owner_id: 'a'.repeat(64), governance_revision: '2', can_transfer: true};
  const security = {status: vi.fn(), authorize: vi.fn()};
  const service = {transfer: vi.fn()};
  beforeEach(() => {
    security.status.mockReset().mockResolvedValue({mfa_enabled: false});
    security.authorize.mockReset().mockResolvedValue('c'.repeat(64));
    service.transfer.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({providers: [
      {provide: AccountSecurityService, useValue: security},
      {provide: CommunityOwnershipService, useValue: service},
    ]});
  });
  async function open() {
    const fixture = TestBed.createComponent(OwnershipTransferDialog);
    fixture.componentRef.setInput('communityId', 'community_' + '1'.repeat(32));
    fixture.componentRef.setInput('memberId', 'b'.repeat(64));
    fixture.componentRef.setInput('memberName', 'New owner');
    fixture.componentRef.setInput('ownership', ownership);
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === label)!;
    const fill = (selector: string, value: string) => {
      const input = document.querySelector<HTMLInputElement>(selector)!;
      input.value = value; input.dispatchEvent(new Event('input', {bubbles: true})); fixture.detectChanges();
    };
    return {fixture, button, fill};
  }
  it('waits for the security status before enabling entered-password verification',async()=>{
    let ready!:(value:unknown)=>void;security.status.mockReturnValueOnce(new Promise(resolve=>{ready=resolve;}));
    const {fixture,button,fill}=await open();fill('input[type="password"]','Correct password!7');
    expect(button('Verify and continue').disabled).toBe(true);
    ready({mfa_enabled:false});await fixture.whenStable();fixture.detectChanges();
    expect(button('Verify and continue').disabled).toBe(false);
    button('Verify and continue').click();await fixture.whenStable();fixture.detectChanges();
    expect(document.body.textContent).toContain('Confirm ownership transfer');
  });
  it('requires password verification and typed confirmation before transferring to the named member', async () => {
    const {fixture, button, fill} = await open();
    expect(button('Verify and continue').disabled).toBe(true);
    fill('input[type="password"]', 'Correct password!7');
    button('Verify and continue').click(); await fixture.whenStable(); fixture.detectChanges();
    expect(security.authorize).toHaveBeenCalledWith('Correct password!7', null, 'transfer-ownership', {scopeId:'community_'+'1'.repeat(32),identityId:'b'.repeat(64),revision:2});
    expect(document.body.textContent).toContain('New owner');
    expect(button('Transfer ownership').disabled).toBe(true);
    expect(service.transfer).not.toHaveBeenCalled();
    fill('input[placeholder="Type TRANSFER to confirm"]', 'TRANSFER');
    button('Transfer ownership').click(); await fixture.whenStable();
    expect(service.transfer).toHaveBeenCalledWith('community_' + '1'.repeat(32), 'b'.repeat(64), ownership, 'c'.repeat(64), 'TRANSFER');
  });
  it('keeps confirmation closed after a rejected password and allows cancellation', async () => {
    security.authorize.mockRejectedValueOnce(new Error('Rejected'));
    const {fixture, button, fill} = await open();
    const closed = vi.fn(); fixture.componentInstance.closed.subscribe(closed);
    fill('input[type="password"]', 'Wrong password!7');
    button('Verify and continue').click(); await fixture.whenStable(); fixture.detectChanges();
    expect(document.body.textContent).toContain('Password or authentication code was not accepted.');
    expect(document.querySelector('input[placeholder="Type TRANSFER to confirm"]')).toBeNull();
    expect(service.transfer).not.toHaveBeenCalled();
    button('Cancel').click(); expect(closed).toHaveBeenCalledWith(false);
  });
});
