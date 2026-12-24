import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {HuaweiAdapter} from './huawei.adapter';
import {LivePushTransport} from './live-push.transport';
import {ApprovedDispatchReference} from './approved-dispatch.reference';
import {validAppIdentifier} from './push-adapter.types';
const id='10000000-0000-4000-8000-000000000001';
const input=()=>({provider:'huawei' as const,organizerId:7,configRevision:1,attemptId:id,deviceToken:'fixture-token',content:{title:'Fixture',body:'Only'},credentials:{appId:'approved-app',packageName:'cn.example.fixture',appSecret:'fixture-secret'}});
test('all application identifiers reject same-origin URL-normalizing dot segments',()=>{assert.equal(validAppIdentifier('.'),false);assert.equal(validAppIdentifier('..'),false);assert.equal(validAppIdentifier('cn.example.fixture'),true);});
test('reference dispatcher requires literal boolean opt-in before accessing store or network',async()=>{
 let calls=0;const store={claimApproved:async()=>{calls++;return{kind:'unavailable' as const};},complete:async()=>{}};const transport={execute:async()=>{calls++;return{status:200,body:''};}};
 for(const enabled of ['true',1,{},null,undefined,false])assert.equal((await new ApprovedDispatchReference(store,transport,enabled as any).dispatch({id:7,role:2},id)).code,'DISPATCH_DISABLED');assert.equal(calls,0);
});
test('Huawei contradictory successful response containing illegal tokens is never accepted',async()=>{
 for(const data of [{code:'80000000',illegal_tokens:['fixture-token']},{code:'80000000',msg:JSON.stringify({illegal_tokens:['fixture-token']})},{code:'80000000',illegal_tokens:'fixture-token'}]){
  const adapter=new HuaweiAdapter({execute:async r=>r.kind==='huawei_auth'?{status:200,body:JSON.stringify({access_token:'fixture-bearer',expires_in:3600})}:{status:200,body:JSON.stringify(data)}});
  const result=await adapter.send(input());assert.equal(result.state,'delivery_unknown');assert.ok(!JSON.stringify(result).includes('fixture-token'));
 }
});
test('Huawei asynchronous auth uses original immutable application identity',async()=>{
 const requests:any[]=[];let release!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve;});
 const adapter=new HuaweiAdapter({execute:async r=>{requests.push(r);if(r.kind==='huawei_auth'){await wait;return{status:200,body:JSON.stringify({access_token:'fixture-bearer',expires_in:3600})};}return{status:200,body:'{"code":"80000000"}'};}});
 const value=input(),pending=adapter.send(value);value.credentials.appId='unapproved-app';value.credentials.appSecret='other-fixture';release();assert.equal((await pending).state,'provider_accepted');assert.equal(requests[1].clientId,'approved-app');
});
test('HTTP2 session still closes if stream teardown itself throws',async()=>{
 let sessionClosed=0;const stream:any=new EventEmitter();stream.setEncoding=()=>undefined;stream.destroy=()=>{throw new Error('fixture-secret');};stream.end=()=>queueMicrotask(()=>{stream.emit('response',{':status':200});stream.emit('end');});
 const session:any=new EventEmitter();session.request=()=>stream;session.destroy=()=>{sessionClosed++;};
 const transport=new LivePushTransport({enabled:true,connectHttp2:(()=>session) as any});
 assert.equal((await transport.execute({kind:'apns',environment:'sandbox',deviceToken:'ab'.repeat(32),authorization:'a.b.c',topic:'cn.example.fixture',attemptId:id,body:'{"aps":{"alert":{"title":"Fixture","body":"Only"}}}'})).status,200);assert.equal(sessionClosed,1);
});
