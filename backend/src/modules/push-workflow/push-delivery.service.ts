import {BadRequestException,ConflictException,ForbiddenException,HttpException,Injectable,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {DataSource,EntityManager} from 'typeorm';
import {exact,revision} from '../push-channels/push-channel.catalog';
import {UUID_V4,PushOutcome,outcome} from '../push-adapters/push-adapter.types';
import {User} from '../users/entities/user.entity';
import {PushFlowCrypto} from './push-flow-crypto.service';
import {PushFlowRuntime} from './push-flow-runtime.service';
import {PushDevice} from './push-device.entity';
import {PushDelivery} from './push-delivery.entity';
export interface DeliveryActor{id:number;role:number;is_guest?:number;status?:number}
interface Payload{title:string;body:string;vivoTemplate?:{templateId:string;templateParams:Record<string,string>}}
const APPROVAL_MS=600000;
@Injectable()
export class PushDeliveryService{
 constructor(private readonly db:DataSource,private readonly crypto:PushFlowCrypto,private readonly runtime:PushFlowRuntime){}
 private owner(a:DeliveryActor){if(!a||![1,2].includes(a.role)||a.is_guest||a.status===0||!Number.isSafeInteger(a.id)||a.id<1)throw new ForbiddenException();return a.id;}
 private uuid(value:unknown){if(typeof value!=='string'||!UUID_V4.test(value))throw new BadRequestException('标识不正确');return value;}
 private async safe<T>(work:()=>Promise<T>):Promise<T>{try{return await work();}catch(e){if(e instanceof HttpException)throw e;if(e?.code==='ER_DUP_ENTRY'||e?.driverError?.code==='ER_DUP_ENTRY')throw new ConflictException('请求已处理，请重新加载');throw new ServiceUnavailableException('推送工作流暂不可用');}}
 private view(r:PushDelivery){return{id:r.id,deviceId:r.device_id,userId:r.user_id,provider:r.provider,mode:r.mode,status:r.status,revision:r.revision,configRevision:r.config_revision,deviceRevision:r.device_revision,createdAt:r.created_at,approvedAt:r.approved_at,approvalExpiresAt:r.approval_expires_at,claimedAt:r.claimed_at,finishedAt:r.finished_at,resultCode:r.result_code,simulated:r.status==='simulated'};}
 private payload(input:Record<string,unknown>,provider:string):Payload{
  const title=input.title,body=input.body;
  if(typeof title!=='string'||!title.trim()||title.length>120||typeof body!=='string'||!body.trim()||body.length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(title+body)||Buffer.from(title+body,'utf8').toString('utf8')!==title+body)throw new BadRequestException('通知文字不正确');
  if(provider==='oppo'&&(Array.from(title).length>50||Array.from(body).length>50))throw new BadRequestException('OPPO标题正文各最多50字');
  if(provider==='xiaomi'&&(Array.from(title).length>49||Array.from(body).length>127))throw new BadRequestException('小米标题最多49字、正文最多127字');
  const result:Payload={title,body};
  if(provider==='vivo'){
   const t=exact(input.vivoTemplate,['templateId','templateParams']);if(typeof t.templateId!=='string'||!t.templateId||t.templateId.length>128)throw new BadRequestException('需要已审核的vivo模板');
   if(!t.templateParams||typeof t.templateParams!=='object'||Array.isArray(t.templateParams)||Object.keys(t.templateParams).length>32)throw new BadRequestException('模板变量不正确');
   const params:Record<string,string>={};for(const[k,v]of Object.entries(t.templateParams)){if(!/^keywords[1-9][0-9]{0,2}$/.test(k)||typeof v!=='string'||Buffer.byteLength(v)>1024)throw new BadRequestException('模板变量不正确');params[k]=v;}
   result.vivoTemplate={templateId:t.templateId,templateParams:params};
  }else if(input.vivoTemplate!==undefined)throw new BadRequestException('该通道不接受模板字段');
  if(Buffer.byteLength(JSON.stringify(result))>4096)throw new BadRequestException('通知内容过长');return result;
 }
 private async record(m:EntityManager,id:string,owner:number,lock=false){let q=m.getRepository(PushDelivery).createQueryBuilder('j').addSelect(['j.payload_ciphertext','j.request_hash','j.approval_hash','j.claim_token']).where('j.id=:id AND j.organizer_id=:owner',{id,owner});if(lock)q=q.setLock('pessimistic_write');const row=await q.getOne();if(!row)throw new NotFoundException('发送记录不存在');return row;}
 private async device(m:EntityManager,id:string,owner:number,lock=true){let q=m.getRepository(PushDevice).createQueryBuilder('d').addSelect('d.token_ciphertext').where('d.id=:id AND d.organizer_id=:owner',{id,owner});if(lock)q=q.setLock('pessimistic_write');const d=await q.getOne();if(!d)throw new NotFoundException('设备不存在');return d;}
 private async eligible(m:EntityManager,j:Pick<PushDelivery,'organizer_id'|'user_id'|'device_revision'|'config_revision'|'app_fingerprint'|'mode'>,d:PushDevice,c:any){
  if(d.user_id!==j.user_id||d.revision!==j.device_revision||d.consent_status==='withdrawn'||!d.token_ciphertext||this.runtime.appFingerprint(c)!==j.app_fingerprint||d.app_fingerprint!==j.app_fingerprint||c.revision!==j.config_revision||c.mode==='disabled')return false;
  const user=await m.getRepository(User).findOne({where:{id:d.user_id}}),owner=await m.getRepository(User).findOne({where:{id:j.organizer_id}});
  if(!user||user.status!==1||user.is_guest||!owner||owner.status!==1||owner.is_guest||![1,2].includes(owner.role))return false;
  return j.mode==='dry_run'||(c.mode==='live'&&d.consent_status==='active'&&!!d.verified_at);
 }
 capabilities(a:DeliveryActor){this.owner(a);return{liveEnabled:this.runtime.liveEnabled(),policy:'single_device_service_only',approvalTtlSeconds:600};}
 list(a:DeliveryActor){const owner=this.owner(a);return this.safe(async()=>({items:(await this.db.getRepository(PushDelivery).find({where:{organizer_id:owner},order:{created_at:'DESC',id:'DESC'},take:100})).map(r=>this.view(r))}));}
 recipients(a:DeliveryActor){const owner=this.owner(a);return this.safe(async()=>({items:(await this.db.getRepository(PushDevice).find({where:{organizer_id:owner},order:{created_at:'DESC'},take:200})).filter(d=>d.consent_status!=='withdrawn').map(d=>({id:d.id,organizerId:d.organizer_id,userId:d.user_id,provider:d.provider,appIdentifier:d.app_identifier,consentStatus:d.consent_status,verified:!!d.verified_at,revision:d.revision,createdAt:d.created_at}))}));}
 get(id:string,a:DeliveryActor){const owner=this.owner(a);this.uuid(id);return this.safe(async()=>{const r=await this.record(this.db.manager,id,owner);return{...this.view(r),...this.crypto.decrypt<Payload>(r.payload_ciphertext,owner,'delivery-payload',id)};});}
 create(input:unknown,a:DeliveryActor){const owner=this.owner(a),raw=exact(input,['deviceId','configRevision','deviceRevision','title','body','mode','idempotencyKey','vivoTemplate']);const deviceId=this.uuid(raw.deviceId),key=this.uuid(raw.idempotencyKey),cr=revision(raw.configRevision),dr=revision(raw.deviceRevision);if(raw.mode!=='dry_run'&&raw.mode!=='live')throw new BadRequestException('发送模式不正确');const mode: 'dry_run' | 'live'=raw.mode;
  return this.safe(()=>this.db.transaction('READ COMMITTED',async m=>{
   const d0=await this.device(m,deviceId,owner,false),c=await this.runtime.loadConfig(m,owner,d0.provider),d=await this.device(m,deviceId,owner),payload=this.payload(raw,d.provider);
   if(d.provider==='vivo'&&payload.vivoTemplate?.templateId!==c.fields.templateId)throw new BadRequestException('模板与当前配置不匹配');
   const hash=this.crypto.digest(JSON.stringify([owner,deviceId,cr,dr,mode,payload]));
   const repo=m.getRepository(PushDelivery),prior=await repo.createQueryBuilder('j').addSelect('j.request_hash').where('j.organizer_id=:owner AND j.idempotency_key=:key',{owner,key}).getOne();
   if(prior){if(prior.request_hash!==hash)throw new ConflictException('幂等键已用于其他内容');return this.view(prior);}
   const proposed={organizer_id:owner,user_id:d.user_id,device_revision:dr,config_revision:cr,app_fingerprint:this.runtime.appFingerprint(c),mode};
   if(!await this.eligible(m,proposed,d,c))throw new ConflictException('设备同意、验证或配置已变化');
   const id=randomUUID(),row=repo.create({...proposed,id,device_id:deviceId,provider:d.provider,status:'draft',revision:1,idempotency_key:key,request_hash:hash,payload_ciphertext:this.crypto.encrypt({...payload},owner,'delivery-payload',id),approval_hash:null,claim_token:null,approved_at:null,approval_expires_at:null,claimed_at:null,finished_at:null,result_code:'DRAFT'});
   return this.view(await repo.save(row));
  }));
 }
 approve(id:string,input:unknown,a:DeliveryActor){const owner=this.owner(a);this.uuid(id);const raw=exact(input,['revision','confirm']),expected=revision(raw.revision);if(raw.confirm!==true)throw new BadRequestException('请确认接收人和完整内容');return this.safe(()=>this.db.transaction('READ COMMITTED',async m=>{
  const initial=await this.record(m,id,owner),c=await this.runtime.loadConfig(m,owner,initial.provider),d=await this.device(m,initial.device_id,owner),row=await this.record(m,id,owner,true);
  if(row.status!=='draft'||row.revision!==expected)throw new ConflictException('草稿状态已变化');if(!await this.eligible(m,row,d,c))throw new ConflictException('设备同意、验证或配置已变化');
  const now=new Date(),expires=new Date(now.getTime()+APPROVAL_MS);row.status='approved';row.approved_at=now;row.approval_expires_at=expires;row.approval_hash=this.crypto.digest(JSON.stringify([row.id,owner,row.request_hash,expires.toISOString()]));row.revision++;row.result_code='APPROVED';return this.view(await m.getRepository(PushDelivery).save(row));
 }));}
 cancel(id:string,input:unknown,a:DeliveryActor){const owner=this.owner(a);this.uuid(id);const raw=exact(input,['revision']),expected=revision(raw.revision);return this.safe(()=>this.db.transaction('READ COMMITTED',async m=>{const row=await this.record(m,id,owner,true);if(!['draft','approved'].includes(row.status)||row.revision!==expected)throw new ConflictException('该记录不能取消');row.status='canceled';row.revision++;row.finished_at=new Date();row.result_code='CANCELED';return this.view(await m.getRepository(PushDelivery).save(row));}));}
 async execute(id:string,input:unknown,a:DeliveryActor){const owner=this.owner(a);this.uuid(id);const raw=exact(input,['revision']),expected=revision(raw.revision),lease=randomUUID();
  const claim=await this.safe(()=>this.db.transaction('READ COMMITTED',async m=>{const row=await this.record(m,id,owner,true);
   if(!['draft','approved'].includes(row.status))return{claimed:false,row};
   if(row.status!=='approved'||row.revision!==expected)throw new ConflictException('请重新审核当前记录');
   if(row.mode==='live'&&!this.runtime.liveEnabled())throw new ForbiddenException('真实推送全局开关未启用');
   if(!row.approval_expires_at||row.approval_expires_at.getTime()<=Date.now()||row.approval_hash!==this.crypto.digest(JSON.stringify([row.id,owner,row.request_hash,row.approval_expires_at.toISOString()])))throw new ConflictException('审批已过期或内容已变化');
   row.status='claimed';row.claim_token=lease;row.claimed_at=new Date();row.result_code='CLAIMED_NO_RETRY';row.revision++;return{claimed:true,row:await m.getRepository(PushDelivery).save(row)};
  }));
  if(!claim.claimed)return this.view(claim.row);
  // Claim is committed BEFORE network. A crash/rollback below never reopens it.
  try{return await this.db.transaction('READ COMMITTED',async m=>{
   const c=await this.runtime.loadConfig(m,owner,claim.row.provider),d=await this.device(m,claim.row.device_id,owner),row=await this.record(m,id,owner,true);
   if(row.status!=='claimed'||row.claim_token!==lease)return this.view(row);
   let result:PushOutcome;
   if(!await this.eligible(m,row,d,c))result=outcome('not_sent','DEVICE_OR_CONFIG_CHANGED');
   else if(row.mode==='dry_run')result=outcome('not_sent','DRY_RUN_ACCEPTED');
   else if(!this.runtime.liveEnabled())result=outcome('not_sent','PUSH_LIVE_DISABLED');
   else{
    const token=this.crypto.decrypt<{deviceToken:string}>(d.token_ciphertext,owner,'device-token',d.id),payload=this.crypto.decrypt<Payload>(row.payload_ciphertext,owner,'delivery-payload',id);
    // Device/config locks remain held through bounded provider submission. Withdrawal
    // either commits first and blocks this send, or follows the already-started attempt.
    result=await this.runtime.send(c,token.deviceToken,{title:payload.title,body:payload.body},id,{purpose:'service',vivoTemplate:payload.vivoTemplate});
   }
   row.status=result.code==='DRY_RUN_ACCEPTED'?'simulated':result.state==='not_sent'?'blocked':result.state;
   row.result_code=/^[A-Z0-9_]{1,64}$/.test(result.code)?result.code:'RESULT_UNCERTAIN';row.finished_at=new Date();row.revision++;return this.view(await m.getRepository(PushDelivery).save(row));
  });}catch{
   // Never blindly retry. Preserve durable claimed state if post-submit DB work failed.
   return{...this.view(claim.row),status:'delivery_unknown' as const,resultCode:'RESULT_PERSISTENCE_UNCERTAIN'};
  }
 }
}
