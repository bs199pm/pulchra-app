import {TestBed} from '@angular/core/testing';
import {CommunityOwnershipService,OWNERSHIP_HOST} from './community-ownership.service';
import {invalidateAccountWork} from './standard-library-bridge';
const owner='pid_'+'a'.repeat(52),other='pid_'+'b'.repeat(51)+'a';
function setup(identity=owner){const host={community:{transfer:vi.fn().mockResolvedValue({revision:'3'}),ownership:vi.fn().mockResolvedValue({owner,ownerActive:true,revision:'9007199254740993',keyEpoch:'1',successor:null})},server:{session:vi.fn().mockResolvedValue({identityId:identity})}};TestBed.configureTestingModule({providers:[{provide:OWNERSHIP_HOST,useValue:()=>host}]});return {host,service:TestBed.inject(CommunityOwnershipService)};}
describe('Central community ownership read',()=>{
 it('uses current server ownership and preserves exact revision strings',async()=>{const {service,host}=setup();expect(await service.status('scope')).toEqual({owner_id:owner,governance_revision:'9007199254740993',can_transfer:true});expect(host.community.ownership).toHaveBeenCalledWith('scope');});
 it('does not offer transfer to a different actor or inactive owner',async()=>{const {service,host}=setup(other);expect((await service.status('scope')).can_transfer).toBe(false);host.server.session.mockResolvedValue({identityId:owner});host.community.ownership.mockResolvedValue({owner,ownerActive:false,revision:'1'});expect((await service.status('scope')).can_transfer).toBe(false);});
 it('rejects a late account result',async()=>{const {service,host}=setup();host.server.session.mockImplementation(async()=>{invalidateAccountWork();return {identityId:owner};});await expect(service.status('scope')).rejects.toThrow('Community ownership is unavailable.');});
 it('checks typed confirmation and current ownership before transfer',async()=>{
  const {service,host}=setup();host.community.ownership.mockResolvedValue({owner,ownerActive:true,revision:'2'});
  const expected={owner_id:owner,governance_revision:'2',can_transfer:true};
  await expect(service.transfer('scope',other,expected,'c'.repeat(64),'wrong')).rejects.toThrow('Invalid ownership transfer');
  expect(host.community.transfer).not.toHaveBeenCalled();
  await expect(service.transfer('scope',other,{...expected,governance_revision:'1'},'c'.repeat(64),'TRANSFER')).rejects.toThrow('Ownership changed');
  expect(host.community.transfer).not.toHaveBeenCalled();
  await service.transfer('scope',other,expected,'c'.repeat(64),'TRANSFER');
  expect(host.community.transfer.mock.calls[0][0]).toMatchObject({scopeId:'scope',revision:2,identityId:other,authorization:'c'.repeat(64)});
 });
 it('rejects an account change while transfer is in flight',async()=>{
  const {service,host}=setup();host.community.ownership.mockResolvedValue({owner,ownerActive:true,revision:'2'});
  host.community.transfer.mockImplementation(async()=>{invalidateAccountWork();return {revision:'3'};});
  await expect(service.transfer('scope',other,{owner_id:owner,governance_revision:'2',can_transfer:true},'c'.repeat(64),'TRANSFER')).rejects.toThrow('Ownership transfer could not be confirmed.');
 });

});
