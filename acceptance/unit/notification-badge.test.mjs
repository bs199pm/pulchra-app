import test from 'node:test';
import assert from 'node:assert/strict';
import {createNotificationBadge} from '../fixtures/legacy-runtime/notification-badge.mjs';
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('badge finds unread items beyond the first page and clears when all are read',async()=>{
  let read=false;
  const calls=[],errors=[];
  const badge=createNotificationBadge({onError:(_,error)=>errors.push(error),open:async()=>({request:async(method,request)=>{
    calls.push(request.query);
    assert.equal(method,'social.request');assert.equal(request.path,'/users/me/notifications');
    assert.ok(Object.values(request.query).every(value=>typeof value==='string'),'Native social query values are strings');
    return {status:200,body:request.query.cursor ? {items:[{read}],cursor:null} : {items:[{read:true}],cursor:'older'}};
  }})});
  badge.account({generation:'one',authenticated:true});await settle();
  assert.equal(badge.unread(),true);assert.deepEqual(calls,[{limit:'100'},{limit:'100',cursor:'older'}]);
  assert.equal(badge.unread('old-account'),false,'Queued account frames cannot receive a different account badge');
  read=true;badge.account({generation:'one',authenticated:true,events:[{type:'profile.notifications.changed'}]});await settle();
  assert.equal(badge.unread(),false);assert.deepEqual(errors,[]);badge.stop();
});

test('empty sign-in status frames do not queue duplicate inbox reads; periodic reconciliation remains',async()=>{
  let time=100,calls=0,complete;
  const badge=createNotificationBadge({now:()=>time,onError:()=>assert.fail('Unexpected read error'),open:async()=>({request:()=>{
    calls++;return new Promise(resolve=>{complete=resolve;});
  }})});
  const page={generation:'one',authenticated:true,events:[],resync_required:false};
  badge.account(page);await settle();
  badge.account(page);badge.account(page);
  complete({status:200,body:{items:[],cursor:null}});await settle();
  assert.equal(calls,1);
  time+=5000;badge.account(page);await settle();assert.equal(calls,2);
  badge.account({...page,resync_required:true});
  complete({status:200,body:{items:[],cursor:null}});await settle();assert.equal(calls,3);
  complete({status:200,body:{items:[{read:false}],cursor:null}});await settle();
  assert.equal(badge.unread(),true);badge.stop();
});

test('lock and account replacement discard in-flight unread results',async()=>{
  const pending=[];
  const badge=createNotificationBadge({onError:()=>assert.fail('Unexpected read error'),open:async()=>({request:()=>new Promise(resolve=>pending.push(resolve))})});
  badge.account({generation:'one',authenticated:true});await settle();
  badge.account({generation:'one',authenticated:false});
  pending.shift()({status:200,body:{items:[{read:false}],cursor:null}});await settle();
  assert.equal(badge.unread(),false);
  badge.account({generation:'two',authenticated:true});await settle();
  badge.account({generation:'three',authenticated:true});
  pending.shift()({status:200,body:{items:[{read:false}],cursor:null}});await settle();
  assert.equal(badge.unread(),false,'Previous account cannot restore its dot');
  pending.shift()({status:200,body:{items:[],cursor:null}});await settle();
  assert.equal(badge.unread(),false);badge.stop();
});
