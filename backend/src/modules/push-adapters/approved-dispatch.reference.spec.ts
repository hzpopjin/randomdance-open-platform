import 'reflect-metadata';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApprovedDispatchReference,ApprovedReferencePlan,ApprovedAttemptStore,approvalFingerprint,applicationIdentity} from './approved-dispatch.reference';
import {PushOutcome,PushTransport} from './push-adapter.types';
const id='10000000-0000-4000-8000-000000000001',owner={id:7,role:2,status:1,is_guest:0};
const now=()=>1800000000000;
function plan():ApprovedReferencePlan{
 const input={provider:'huawei' as const,organizerId:7,configRevision:2,attemptId:id,deviceToken:'fixture-device-token',content:{title:'Test',body:'Fixture only'},credentials:{appId:'fixture-app',packageName:'cn.example.fixture',appSecret:'fixture-secret'}};
 const value:ApprovedReferencePlan={input,target:{organizerId:7,provider:'huawei',appIdentity:applicationIdentity(input),recipientRef:'fixture-user-9',consentRevision:3,serviceConsent:true},approval:{actorId:7,expiresAt:now()+60000,fingerprint:''}};
 value.approval.fingerprint=approvalFingerprint(value);return value;
}
function fixture(value=plan()){
 let claimed=false,claims=0,failComplete=false;const audit:PushOutcome[]=[],requests:any[]=[];
 const store:ApprovedAttemptStore={claimApproved:async(who,attempt)=>{claims++;if(who!==7||attempt!==id)return{kind:'unavailable'};if(claimed)return{kind:'already_claimed'};claimed=true;return{kind:'claimed',lease:'fixture-lease',plan:structuredClone(value)};},complete:async(who,attempt,lease,result)=>{assert.equal(who,7);assert.equal(attempt,id);assert.equal(lease,'fixture-lease');if(failComplete)throw new Error('fixture-secret');audit.push(result);}};
 const transport:PushTransport={execute:async req=>{requests.push(req);return req.kind==='huawei_auth'?{status:200,body:JSON.stringify({access_token:'fixture-bearer',expires_in:3600})}:{status:200,body:JSON.stringify({code:'80000000',msg:'fixture-device-token'})};}};
 return{value,store,transport,audit,requests,engine:new ApprovedDispatchReference(store,transport,true,now),claims:()=>claims,failComplete:()=>{failComplete=true;}};
}
test('reference dispatch defaults disabled before store/transport and rejects unauthorized actors',async()=>{
 const f=fixture();assert.equal((await new ApprovedDispatchReference(f.store,f.transport).dispatch(owner,id)).code,'DISPATCH_DISABLED');assert.equal(f.claims(),0);
 for(const actor of [null,{...owner,role:0},{...owner,is_guest:1},{...owner,status:0},{...owner,id:0}])assert.equal((await f.engine.dispatch(actor as any,id)).state,'not_sent');
 assert.equal(f.claims(),0);assert.deepEqual(f.requests,[]);
});
test('durable one-shot store contract blocks repeated/concurrent requests after first claim',async()=>{
 const f=fixture(),results=await Promise.all([f.engine.dispatch(owner,id),f.engine.dispatch(owner,id),f.engine.dispatch(owner,id)]);
 assert.equal(results.filter(x=>x.state==='provider_accepted').length,1);assert.equal(results.filter(x=>x.code==='DISPATCH_ALREADY_CLAIMED').length,2);
 assert.equal(f.requests.filter(x=>x.kind==='huawei_send').length,1);assert.equal(f.audit.length,1);
 assert.equal((await f.engine.dispatch(owner,id)).code,'DISPATCH_ALREADY_CLAIMED');
});
test('claimed plan binds owner, device app/environment, consent, approval, revision, content and target',async()=>{
 const changes:Array<(p:ApprovedReferencePlan)=>void>=[p=>{p.input.organizerId=8;},p=>{p.target.organizerId=8;},p=>{p.target.provider='apns_production';},p=>{p.target.appIdentity='forged';},p=>{p.target.serviceConsent=false as any;},p=>{p.target.consentRevision++;},p=>{p.approval.actorId=8;},p=>{p.approval.expiresAt=now();},p=>{p.input.configRevision++;},p=>{p.input.deviceToken='changed-token';},p=>{p.input.content.body='changed-message';},p=>{p.target.recipientRef='other-user';}];
 for(const change of changes){const value=plan();change(value);const f=fixture(value),result=await f.engine.dispatch(owner,id);assert.equal(result.code,'DISPATCH_APPROVAL_INVALID');assert.deepEqual(f.requests,[]);assert.equal(f.audit.length,1);}
});
test('missing approval and cross-owner store lookup fail closed without network',async()=>{
 const f=fixture();assert.equal((await f.engine.dispatch({...owner,id:8},id)).code,'DISPATCH_NOT_APPROVED');assert.deepEqual(f.requests,[]);
 const failStore={claimApproved:async()=>{throw new Error('fixture-secret');},complete:async()=>{}} as ApprovedAttemptStore;
 const result=await new ApprovedDispatchReference(failStore,f.transport,true,now).dispatch(owner,id);assert.equal(result.code,'DISPATCH_STORE_UNAVAILABLE');assert.ok(!JSON.stringify(result).includes('fixture-secret'));
});
test('post-send persistence failure never reopens a claim or automatically repeats provider request',async()=>{
 const f=fixture();f.failComplete();const first=await f.engine.dispatch(owner,id);assert.equal(first.code,'DISPATCH_AUDIT_UNCONFIRMED');assert.equal(first.state,'delivery_unknown');
 assert.equal((await f.engine.dispatch(owner,id)).code,'DISPATCH_ALREADY_CLAIMED');assert.equal(f.requests.filter(x=>x.kind==='huawei_send').length,1);
 assert.ok(!JSON.stringify([first,f.audit]).includes('fixture-secret'));
});
test('vivo approval fingerprint covers explicit template identity and parameter values',()=>{
 const p=plan();p.input={...p.input,provider:'vivo',vivoTemplate:{templateId:'approved-template',templateParams:{keywords1:'fixture'}}} as any;p.target.provider='vivo';p.target.appIdentity=applicationIdentity(p.input);
 const first=approvalFingerprint(p);(p.input as any).vivoTemplate.templateParams.keywords1='changed';assert.notEqual(approvalFingerprint(p),first);
 (p.input as any).vivoTemplate.templateParams.keywords1='fixture';(p.input as any).vivoTemplate.templateId='other';assert.notEqual(approvalFingerprint(p),first);
});
