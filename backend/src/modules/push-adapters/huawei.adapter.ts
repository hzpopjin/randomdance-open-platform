import { createHash } from 'node:crypto';
import { HuaweiAdapterInput, PushOutcome, PushTransport, PushTransportError, jsonObject, outcome, validAppIdentifier, validBase, validHuaweiToken } from './push-adapter.types';
interface CachedAuth {token:string;expiresAt:number;createdAt:number}
const CACHE_LIMIT=128;
/** HMS Android v1 only. Not HarmonyOS v3; no Nest registration or device mutation. */
export class HuaweiAdapter {
  private readonly auth=new Map<string,CachedAuth>();
  private readonly pending=new Map<string,Promise<CachedAuth|PushOutcome>>();
  constructor(private readonly transport:PushTransport,private readonly now:()=>number=Date.now){}
  async send(input:HuaweiAdapterInput):Promise<PushOutcome> {
    if(!validBase(input) || input.provider!=='huawei' || !validHuaweiToken(input.deviceToken))return outcome('not_sent','HUAWEI_INPUT_INVALID');
    const c=input.credentials;
    if(!c || !validAppIdentifier(c.appId) || !validAppIdentifier(c.packageName) || typeof c.appSecret!=='string' || !c.appSecret.length || c.appSecret.length>4096 || /\s/.test(c.appSecret) || (c.channelId!==undefined && c.channelId!=='' && !validAppIdentifier(c.channelId)))return outcome('not_sent','HUAWEI_CONFIG_INVALID');
    const {appId,appSecret}=c;
    // Reconstruct strict payload. Never spread caller data, navigation URLs or options.
    const android={ttl:'0s',notification:{click_action:{type:3},...(c.channelId ? {channel_id:c.channelId} : {})}};
    const message={notification:{title:input.content.title,body:input.content.body},android,token:[input.deviceToken]};
    const body=JSON.stringify({validate_only:false,message});
    if(Buffer.byteLength(JSON.stringify({validate_only:false,message:{...message,token:[]}}))>4096 || Buffer.byteLength(body)>8192)return outcome('not_sent','HUAWEI_PAYLOAD_TOO_LARGE');
    const key=createHash('sha256').update(JSON.stringify([input.organizerId,input.configRevision,c.appId,c.packageName,c.appSecret])).digest('hex');
    const auth=await this.getAuth(key,appId,appSecret);
    if(!('token' in auth))return auth;
    try {
      const response=await this.transport.execute({kind:'huawei_send',clientId:appId,accessToken:auth.token,body});
      if(!Number.isInteger(response.status) || response.status<100 || response.status>599)return outcome('delivery_unknown','HUAWEI_RESPONSE_UNCERTAIN');
      if(response.status>=500)return outcome('delivery_unknown','HUAWEI_RESPONSE_UNCERTAIN');
      if(response.status>=400 && response.status<500)return outcome('provider_rejected','HUAWEI_HTTP_REJECTED');
      if(response.status!==200 || typeof response.body!=='string' || Buffer.byteLength(response.body)>16384)return outcome('delivery_unknown','HUAWEI_RESPONSE_UNCERTAIN');
      const parsed=jsonObject(response.body),rawCode=parsed?.code;
      const code=typeof rawCode==='string' ? rawCode : typeof rawCode==='number' && Number.isSafeInteger(rawCode) ? String(rawCode) : '';
      if(!/^\d{8}$/.test(code))return outcome('delivery_unknown','HUAWEI_RESPONSE_UNCERTAIN');
      if(code==='80000000'){
        const details=typeof parsed?.msg==='string' ? jsonObject(parsed.msg) : null;
        for(const value of [parsed?.illegal_tokens,details?.illegal_tokens])if(value!==undefined&&(!Array.isArray(value)||value.length))return outcome('delivery_unknown','HUAWEI_RESPONSE_UNCERTAIN');
        return outcome('provider_accepted','HUAWEI_ACCEPTED');
      }
      // Never echo msg/illegal_tokens/requestId. Single-token partial-success is ambiguous.
      const reasons:Record<string,string>={'80200001':'HUAWEI_AUTH_REJECTED','80200003':'HUAWEI_AUTH_EXPIRED','80300007':'HUAWEI_TOKEN_OR_APP_REJECTED','80300008':'HUAWEI_PAYLOAD_REJECTED','80300010':'HUAWEI_TARGETS_REJECTED'};
      if(Object.prototype.hasOwnProperty.call(reasons,code))return outcome('provider_rejected',reasons[code]);
      return outcome('delivery_unknown','HUAWEI_RESPONSE_UNCERTAIN');
    }catch(error){
      if(error instanceof PushTransportError && ['disabled','invalid_request'].includes(error.kind))return outcome('not_sent',error.kind==='disabled' ? 'TRANSPORT_DISABLED' : 'HUAWEI_REQUEST_INVALID');
      return outcome('delivery_unknown','HUAWEI_TRANSPORT_UNCERTAIN');
    }
  }
  private async getAuth(key:string,clientId:string,clientSecret:string):Promise<CachedAuth|PushOutcome> {
    const now=this.now();
    if(!Number.isFinite(now) || now<0)return outcome('not_sent','HUAWEI_CLOCK_INVALID');
    for(const [id,value] of this.auth)if(value.expiresAt<=now || now<value.createdAt)this.auth.delete(id);
    const cached=this.auth.get(key);
    if(cached){this.auth.delete(key);this.auth.set(key,cached);return cached;}
    const inFlight=this.pending.get(key);if(inFlight)return inFlight;
    // Bound concurrent auth state as well as cached bearer state; never evict active work.
    if(this.pending.size>=CACHE_LIMIT)return outcome('not_sent','HUAWEI_AUTH_CAPACITY');
    const issued=this.issueAuth(clientId,clientSecret);
    this.pending.set(key,issued);
    try {
      const result=await issued;
      if('token' in result){while(this.auth.size>=CACHE_LIMIT)this.auth.delete(this.auth.keys().next().value!);this.auth.set(key,result);}
      return result;
    }finally{this.pending.delete(key);}
  }
  private async issueAuth(clientId:string,clientSecret:string):Promise<CachedAuth|PushOutcome> {
    try{
      const response=await this.transport.execute({kind:'huawei_auth',clientId,clientSecret});
      if(response.status!==200 || typeof response.body!=='string' || Buffer.byteLength(response.body)>16384)return outcome('not_sent','HUAWEI_AUTH_UNAVAILABLE');
      const parsed=jsonObject(response.body),token=parsed?.access_token,rawTtl=parsed?.expires_in;
      const ttl=(typeof rawTtl==='number' || (typeof rawTtl==='string' && /^\d+$/.test(rawTtl))) ? Number(rawTtl) : NaN;
      if(typeof token!=='string' || token.length>8192 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token) || !Number.isSafeInteger(ttl) || ttl<=60 || ttl>86400)return outcome('not_sent','HUAWEI_AUTH_RESPONSE_INVALID');
      // Vendor commonly returns 3600s. Local cap and refresh skew prevent overlong caching.
      const issuedAt=this.now();
      if(!Number.isFinite(issuedAt)||issuedAt<0)return outcome('not_sent','HUAWEI_CLOCK_INVALID');
      return {token,createdAt:issuedAt,expiresAt:issuedAt+(Math.min(ttl,3600)-60)*1000};
    }catch(error){return outcome('not_sent',error instanceof PushTransportError && error.kind==='disabled' ? 'TRANSPORT_DISABLED' : 'HUAWEI_AUTH_UNAVAILABLE');}
  }
}
