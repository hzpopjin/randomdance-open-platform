import { createHash } from 'node:crypto';
import { AdapterInput, PushOutcome, PushTransport, UUID_V4, outcome, validBase } from './push-adapter.types';
import { ApnsAdapter } from './apns.adapter';
import { HuaweiAdapter } from './huawei.adapter';
import { HonorAdapter } from './honor.adapter';
import { VivoAdapter } from './vivo.adapter';
import { OppoAdapter } from './oppo.adapter';
import { XiaomiAdapter } from './xiaomi.adapter';
export interface DispatchActor {id:number;role:number;is_guest?:number;status?:number}
export interface ApprovedReferencePlan {
  input:AdapterInput;
  target:{organizerId:number;provider:string;appIdentity:string;recipientRef:string;consentRevision:number;serviceConsent:true};
  approval:{actorId:number;expiresAt:number;fingerprint:string};
}
export interface AttemptClaim {
  kind:'claimed';
  /** Opaque store-generated lease; not exposed to clients. Must be bound to owner and delivery ID. */
  lease:string;
  plan:ApprovedReferencePlan;
}
export interface ApprovedAttemptStore {
  /**
   * Production integration MUST atomically validate owner, stored approval, live
   * consent, current app/config revision and unique (owner,deliveryId), then mark
   * 'claimed' durably BEFORE returning credentials. Never reopen a claimed row,
   * even after a crash/timeout. No implementation or HTTP endpoint is supplied.
   */
  claimApproved(ownerId:number,deliveryId:string):Promise<AttemptClaim|{kind:'already_claimed'}|{kind:'unavailable'}>;
  /** Compare-and-set by owner,deliveryId,lease; store only fixed safe outcome fields. */
  complete(ownerId:number,deliveryId:string,lease:string,result:PushOutcome):Promise<void>;
}
export function applicationIdentity(input:AdapterInput):string {
  const c=input.credentials;
  const value=input.provider==='apns_sandbox'||input.provider==='apns_production'
    ? [input.provider,(c as any).bundleId] : [input.provider,(c as any).appId,(c as any).packageName];
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
/** Approval binds immutable content/target/config revision, never just a guessed ID. */
export function approvalFingerprint(plan:Pick<ApprovedReferencePlan,'input'|'target'>):string {
  const {input,target}=plan;
  return createHash('sha256').update(JSON.stringify([input.organizerId,input.attemptId,input.provider,input.configRevision,
    applicationIdentity(input),createHash('sha256').update(JSON.stringify(Object.entries(input.credentials).sort(([a],[b])=>a.localeCompare(b)))).digest('hex'),target.organizerId,target.provider,target.appIdentity,target.recipientRef,target.consentRevision,
    target.serviceConsent,createHash('sha256').update(input.deviceToken).digest('hex'),input.content.title,input.content.body, input.provider==='vivo' ? (input.vivoTemplate ? [input.vivoTemplate.templateId,Object.entries(input.vivoTemplate.templateParams).sort(([a],[b])=>a.localeCompare(b))] : null) : null])).digest('hex');
}
/**
 * Suggested integration contract, NOT a deployed authorization policy. No Nest
 * registration, controller, device registration, approval UI or real store exists.
 * Both this orchestrator and LivePushTransport independently default to disabled.
 */
export class ApprovedDispatchReference {
  private readonly apns:ApnsAdapter;private readonly huawei:HuaweiAdapter;private readonly honor:HonorAdapter;private readonly vivo:VivoAdapter;private readonly oppo:OppoAdapter;private readonly xiaomi:XiaomiAdapter;
  constructor(private readonly store:ApprovedAttemptStore,transport:PushTransport,private readonly allowDispatch=false,private readonly now:()=>number=Date.now){this.apns=new ApnsAdapter(transport,now);this.huawei=new HuaweiAdapter(transport,now);this.honor=new HonorAdapter(transport,now);this.vivo=new VivoAdapter(transport,now);this.oppo=new OppoAdapter(transport,now);this.xiaomi=new XiaomiAdapter(transport,now);}
  async dispatch(actor:DispatchActor,deliveryId:string):Promise<PushOutcome>{
    if(this.allowDispatch!==true)return outcome('not_sent','DISPATCH_DISABLED');
    if(!actor || ![1,2].includes(actor.role) || actor.is_guest || actor.status===0 || !Number.isSafeInteger(actor.id) || actor.id<1 || typeof deliveryId!=='string' || !UUID_V4.test(deliveryId))return outcome('not_sent','DISPATCH_UNAUTHORIZED');
    const ownerId=actor.id;
    let claim:Awaited<ReturnType<ApprovedAttemptStore['claimApproved']>>;
    try{claim=await this.store.claimApproved(ownerId,deliveryId);}catch{return outcome('not_sent','DISPATCH_STORE_UNAVAILABLE');}
    if(claim.kind==='already_claimed')return outcome('delivery_unknown','DISPATCH_ALREADY_CLAIMED');
    if(claim.kind!=='claimed')return outcome('not_sent','DISPATCH_NOT_APPROVED');
    const lease=claim.lease;
    let result:PushOutcome;
    try{
      const frozenPlan=structuredClone(claim.plan);
      const {input,target,approval}=frozenPlan;
      const now=this.now();
      if(!validBase(input) || input.organizerId!==ownerId || input.attemptId!==deliveryId || target.organizerId!==ownerId
        || target.provider!==input.provider || target.appIdentity!==applicationIdentity(input) || target.serviceConsent!==true
        || typeof target.recipientRef!=='string' || !target.recipientRef.length || target.recipientRef.length>128
        || !Number.isSafeInteger(target.consentRevision) || target.consentRevision<1 || approval.actorId!==ownerId
        || !Number.isFinite(now) || !Number.isFinite(approval.expiresAt) || approval.expiresAt<=now
        || approval.fingerprint!==approvalFingerprint(frozenPlan))result=outcome('not_sent','DISPATCH_APPROVAL_INVALID');
      else if(input.provider==='apns_sandbox'||input.provider==='apns_production')result=await this.apns.send(input);
      else if(input.provider==='huawei')result=await this.huawei.send({...input,provider:'huawei'});
      else if(input.provider==='honor')result=await this.honor.send({...input,provider:'honor'});
      else if(input.provider==='vivo')result=await this.vivo.send({...input,provider:'vivo'});
      else if(input.provider==='oppo')result=await this.oppo.send({...input,provider:'oppo'});
      else if(input.provider==='xiaomi')result=await this.xiaomi.send({...input,provider:'xiaomi'});
      else result=outcome('not_sent','DISPATCH_PROVIDER_UNSUPPORTED');
    }catch{result=outcome('delivery_unknown','DISPATCH_RESULT_UNCERTAIN');}
    try{await this.store.complete(ownerId,deliveryId,lease,result);}catch{return outcome('delivery_unknown','DISPATCH_AUDIT_UNCONFIRMED');}
    return result;
  }
}
