import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { PushChannel } from '../push-channels/push-channel.entity';
import { PushSecretService } from '../push-channels/push-secret.service';
import { catalog } from '../push-channels/push-channel.catalog';
import { AdapterInput, AlertContent, PushOutcome, PushTransport, PushTransportError, outcome } from '../push-adapters/push-adapter.types';
import { ApnsAdapter } from '../push-adapters/apns.adapter';
import { HuaweiAdapter } from '../push-adapters/huawei.adapter';
import { OppoAdapter } from '../push-adapters/oppo.adapter';
import { XiaomiAdapter } from '../push-adapters/xiaomi.adapter';
import { HonorAdapter } from '../push-adapters/honor.adapter';
import { VivoAdapter } from '../push-adapters/vivo.adapter';
export const PUSH_FLOW_TRANSPORT=Symbol('PUSH_FLOW_TRANSPORT');
export interface FlowSendOptions {purpose:'verification'|'service';verificationCode?:string;vivoTemplate?:{templateId:string;templateParams:Record<string,string>}}
@Injectable()
export class PushFlowRuntime {
 private adapters:{apns:ApnsAdapter;huawei:HuaweiAdapter;oppo:OppoAdapter;xiaomi:XiaomiAdapter;honor:HonorAdapter;vivo:VivoAdapter};
 constructor(private readonly config:ConfigService,private readonly secrets:PushSecretService,@Inject(PUSH_FLOW_TRANSPORT) transport:PushTransport){
  // Recheck global gate at every wire call, including between OAuth and send.
  const gated:PushTransport={execute:r=>{if(!this.liveEnabled())return Promise.reject(new PushTransportError('disabled'));return transport.execute(r);}};
  this.adapters={apns:new ApnsAdapter(gated),huawei:new HuaweiAdapter(gated),oppo:new OppoAdapter(gated),xiaomi:new XiaomiAdapter(gated),honor:new HonorAdapter(gated),vivo:new VivoAdapter(gated)};
 }
 liveEnabled(){return this.config.get<string>('PUSH_LIVE_ENABLED')==='true';}
 async loadConfig(manager:EntityManager,owner:number,provider:string,lock=true):Promise<PushChannel>{
  catalog(provider);let q=manager.getRepository(PushChannel).createQueryBuilder('c').addSelect('c.secrets_ciphertext').where('c.organizer_id=:owner AND c.provider=:provider',{owner,provider});if(lock)q=q.setLock('pessimistic_write');const row=await q.getOne();if(!row)throw new NotFoundException('推送通道未配置');return row;
 }
 appIdentifier(row:PushChannel){return row.provider.startsWith('apns_')?row.fields.bundleId:row.fields.packageName;}
 appFingerprint(row:PushChannel){return createHash('sha256').update(JSON.stringify([row.organizer_id,row.provider,this.appIdentifier(row),row.provider.startsWith('apns_')?row.fields.teamId:row.fields.appId])).digest('hex');}
 verificationReady(row:PushChannel){
  const c=catalog(row.provider);if(row.mode!=='live'||!c.requiredFields.every(k=>!!row.fields[k])||!c.requiredSecrets.every(k=>row.secret_presence[k]===true))return false;
  if(['oppo','xiaomi'].includes(row.provider))return !!row.fields.verificationChannelId;
  if(row.provider==='vivo')return !!row.fields.verificationTemplateId&&/^keywords[1-9][0-9]{0,2}$/.test(row.fields.verificationCodeKey||'');return true;
 }
 async send(row:PushChannel,deviceToken:string,content:AlertContent,attemptId:string,options:FlowSendOptions):Promise<PushOutcome>{
  if(!this.liveEnabled()||row.mode!=='live')return outcome('not_sent','PUSH_LIVE_DISABLED');
  try{
   if(options.purpose==='verification'&&!this.verificationReady(row))return outcome('not_sent','VERIFICATION_CONFIG_REQUIRED');
   const secret=this.secrets.decrypt(row.secrets_ciphertext,row.organizer_id,row.provider),f=row.fields;
   const base={organizerId:row.organizer_id,configRevision:row.revision,attemptId,deviceToken,content:{title:content.title,body:content.body}};
   if(row.provider==='apns_sandbox'||row.provider==='apns_production')return this.adapters.apns.send({...base,provider:row.provider,credentials:{teamId:f.teamId,keyId:f.keyId,bundleId:f.bundleId,authKey:secret.authKey}});
   const credentials={appId:f.appId,packageName:f.packageName,appSecret:secret.appSecret};
   const verification=options.purpose==='verification';
   if(row.provider==='huawei')return this.adapters.huawei.send({...base,provider:'huawei',credentials:{...credentials,channelId:f.channelId||undefined}});
   if(row.provider==='oppo')return this.adapters.oppo.send({...base,provider:'oppo',credentials:{...credentials,appKey:secret.appKey,channelId:verification?f.verificationChannelId:f.channelId,category:verification?'ACCOUNT':f.category}});
   if(row.provider==='xiaomi')return this.adapters.xiaomi.send({...base,provider:'xiaomi',credentials:{...credentials,channelId:verification?f.verificationChannelId:f.channelId}});
   if(row.provider==='honor')return this.adapters.honor.send({...base,provider:'honor',credentials:{...credentials,appKey:secret.appKey}});
   if(row.provider==='vivo'){
    const template=verification?{templateId:f.verificationTemplateId,templateParams:{[f.verificationCodeKey]:options.verificationCode||''}}:options.vivoTemplate;
    return this.adapters.vivo.send({...base,provider:'vivo',credentials:{...credentials,appKey:secret.appKey,templateId:verification?f.verificationTemplateId:f.templateId},vivoTemplate:template});
   }
   return outcome('not_sent','PROVIDER_UNSUPPORTED');
  }catch{return outcome('not_sent','PUSH_RUNTIME_UNAVAILABLE');}
 }
}
