import 'reflect-metadata';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ConfigService} from '@nestjs/config';
import {PushFlowCrypto} from './push-flow-crypto.service';
import {PushFlowRuntime} from './push-flow-runtime.service';
import {PushDeviceService} from './push-device.service';
import {PushDeliveryService} from './push-delivery.service';
import {ForbiddenException, BadRequestException, ServiceUnavailableException} from '@nestjs/common';
const key=Buffer.alloc(32,19).toString('base64');
test('workflow ciphertext binds owner, purpose and record; tokens and payloads never appear at rest',()=>{
 const c=new PushFlowCrypto(new ConfigService({PUSH_CONFIG_ENCRYPTION_KEY:key}));
 const value={deviceToken:'synthetic-private-device-token'};
 const encrypted=c.encrypt(value,1,'token','record');
 assert.ok(!encrypted.includes(value.deviceToken));assert.deepEqual(c.decrypt(encrypted,1,'token','record'),value);
 assert.notEqual(encrypted,c.encrypt(value,1,'token','record'));
 for(const [owner,purpose,id] of [[2,'token','record'],[1,'payload','record'],[1,'token','other']] as const) assert.throws(()=>c.decrypt(encrypted,owner,purpose,id),ServiceUnavailableException);
 assert.throws(()=>c.decrypt(encrypted.slice(0,-3)+'aaa',1,'token','record'),ServiceUnavailableException);
});
test('workflow crypto fails closed without an explicit proper storage key',()=>{
 for(const value of [undefined,'', 'development',Buffer.alloc(16).toString('base64')]){
 const c=new PushFlowCrypto(new ConfigService({PUSH_CONFIG_ENCRYPTION_KEY:value}));assert.throws(()=>c.digest('x'),ServiceUnavailableException);
 }
});
test('workflow HMAC matches only the exact value',()=>{const c=new PushFlowCrypto(new ConfigService({PUSH_CONFIG_ENCRYPTION_KEY:key}));const h=c.digest('12345678');assert.ok(c.matches('12345678',h));assert.ok(!c.matches('87654321',h));assert.ok(!c.matches('12345678',null));});
test('global disabled gate blocks every provider before secrets or network',async()=>{
 let calls=0;const runtime=new PushFlowRuntime(new ConfigService({}),{decrypt:()=>{throw new Error('must not decrypt');}} as any,{execute:async()=>{calls++;throw new Error('must not send');}});
 for(const provider of ['apns_sandbox','apns_production','huawei','oppo','xiaomi','honor','vivo']){
 const result=await runtime.send({provider,mode:'live'} as any,'synthetic',{title:'test',body:'test'},'test',{purpose:'service'});assert.equal(result.code,'PUSH_LIVE_DISABLED');
 }assert.equal(calls,0);
});
test('nonexact truthy configuration cannot enable real transport',()=>{for(const setting of [true,1,'TRUE','1','false',undefined])assert.equal(new PushFlowRuntime(new ConfigService({PUSH_LIVE_ENABLED:setting}),{} as any,{} as any).liveEnabled(),false);});
test('participant routes reject guests, disabled users and incomplete authenticated actors before DB',()=>{
 const s=new PushDeviceService({} as any,{} as any,{} as any);
 for(const a of [{id:1,role:3,is_guest:1,status:1},{id:1,role:3,is_guest:0,status:0},{id:1,role:3},{id:0,role:3,is_guest:0,status:1}])assert.throws(()=>s.list(a),ForbiddenException);
});
test('delivery routes reject ordinary participants before DB',()=>{const s=new PushDeliveryService({} as any,{} as any,{} as any);for(const a of [{id:1,role:3},{id:1,role:2,is_guest:1},{id:1,role:2,status:0}])assert.throws(()=>s.list(a),ForbiddenException);});
test('enrollment requires explicit consent and rejects schedule, marketing and bulk fields',()=>{
 const s=new PushDeviceService({} as any,{} as any,{} as any),a={id:1,role:3,is_guest:0,status:1};
 const body={organizerId:2,provider:'huawei',appIdentifier:'cn.test.app',deviceToken:'test-token',consent:true,idempotencyKey:'11111111-1111-4111-8111-111111111111'};
 for(const patch of [{consent:false},{consent:undefined},{schedule:'tomorrow'},{marketing:true},{deviceTokens:['a','b']}])assert.throws(()=>s.enroll({...body,...patch},a),BadRequestException);
});

test('workflow routes suppress token, OTP, body and SQL failure logging',async()=>{
 const {SystemLogService}=await import('../system-logs/system-log.service');let writes=0;
 const logs=new SystemLogService({create:()=>{writes++;},save:()=>{writes++;}} as any);
 for(const path of ['/api/push-devices','/api/push-devices/x/confirm','/api/admin/push-deliveries/x/execute','/api/%70ush-devices'])await logs.createFromRequest({originalUrl:path,body:{deviceToken:'private',code:'12345678',body:'private'}} as any,{level:'error',type:'api_error',message:'private',error_stack:'private'});
 assert.equal(writes,0);
});
