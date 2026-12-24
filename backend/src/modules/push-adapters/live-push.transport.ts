import * as http2 from 'node:http2';
import { PushTransport, PushTransportError, PushTransportRequest, PushTransportResponse, UUID_V4, jsonObject, validApnsToken, validAppIdentifier, validHuaweiToken } from './push-adapter.types';
const RESPONSE_LIMIT=16*1024;
const APNS_ORIGINS={sandbox:'https://api.sandbox.push.apple.com',production:'https://api.push.apple.com'} as const;
const HUAWEI_OAUTH='https://oauth-login.cloud.huawei.com/oauth2/v3/token';
const HUAWEI_SEND='https://push-api.cloud.huawei.com';
const HONOR_OAUTH='https://iam.developer.honor.com/auth/realms/developer/protocol/openid-connect/token';
const HONOR_SEND='https://push-api.cloud.hihonor.com';
const OPPO_AUTH='https://api-push-cn.heytapmobi.com/server/v1/auth';
const OPPO_SEND='https://api-push-cn.heytapmobi.com/server/v1/message/notification/unicast';
const VIVO_ORIGIN='https://api-push.vivo.com.cn';
const XIAOMI_SEND='https://api.xmpush.xiaomi.com/v3/message/regid';
function bearer(value:unknown):value is string{return typeof value==='string'&&value.length>0&&value.length<=8192&&/^[\x21-\x7e]+$/.test(value);}
function timestamp(value:unknown):boolean{return typeof value==='string'&&/^\d{13}$/.test(value);}
function boundedText(value:unknown,max:number):value is string{return typeof value==='string'&&value.trim().length>0&&Array.from(value).length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)&&Buffer.from(value,'utf8').toString('utf8')===value;}
function keys(value:unknown,allowed:string[]):value is Record<string,any> {return !!value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).every(key=>allowed.includes(key));}
function alert(value:unknown):boolean {return keys(value,['title','body']) && typeof value.title==='string' && value.title.trim().length>0 && value.title.length<=120 && typeof value.body==='string' && value.body.trim().length>0 && value.body.length<=2000;}
function validRequest(r:PushTransportRequest):boolean {
  if (!r || typeof r!=='object') return false;
  if (r.kind==='huawei_auth'||r.kind==='honor_auth'||r.kind==='vivo_oauth') return keys(r,['kind','clientId','clientSecret']) && validAppIdentifier(r.clientId) && typeof r.clientSecret==='string' && r.clientSecret.length>0 && r.clientSecret.length<=4096 && !/\s/.test(r.clientSecret);
  if (r.kind==='apns') {
    if (!keys(r,['kind','environment','deviceToken','authorization','topic','attemptId','body']) || !Object.prototype.hasOwnProperty.call(APNS_ORIGINS,r.environment) || !validApnsToken(r.deviceToken) || !validAppIdentifier(r.topic) || !UUID_V4.test(r.attemptId) || typeof r.authorization!=='string' || r.authorization.length>4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(r.authorization) || typeof r.body!=='string' || Buffer.byteLength(r.body)>4096) return false;
    const body=jsonObject(r.body);
    return keys(body,['aps']) && keys(body.aps,['alert','sound']) && alert(body.aps.alert) && (body.aps.sound===undefined || body.aps.sound==='default');
  }
  if (r.kind==='huawei_send') {
    if (!keys(r,['kind','clientId','accessToken','body']) || !validAppIdentifier(r.clientId) || typeof r.accessToken!=='string' || r.accessToken.length>8192 || !/^[A-Za-z0-9._~+/-]+=*$/.test(r.accessToken) || typeof r.body!=='string' || Buffer.byteLength(r.body)>8192) return false;
    const body=jsonObject(r.body);
    if (!keys(body,['validate_only','message']) || body.validate_only!==false || !keys(body.message,['notification','android','token']) || !alert(body.message.notification) || !Array.isArray(body.message.token) || body.message.token.length!==1 || !validHuaweiToken(body.message.token[0])) return false;
    const android=body.message.android;
    if (!keys(android,['ttl','notification']) || android.ttl!=='0s' || !keys(android.notification,['click_action','channel_id']) || !keys(android.notification.click_action,['type']) || android.notification.click_action.type!==3 || (android.notification.channel_id!==undefined && !validAppIdentifier(android.notification.channel_id))) return false;
    return Buffer.byteLength(JSON.stringify({...body,message:{...body.message,token:[]}}))<=4096;
  }
  if(r.kind==='honor_send'){
    if(!keys(r,['kind','appId','accessToken','timestamp','body'])||!validAppIdentifier(r.appId)||!bearer(r.accessToken)||!timestamp(r.timestamp)||typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return false;
    const b=jsonObject(r.body);
    return keys(b,['android','token'])&&Array.isArray(b.token)&&b.token.length===1&&validHuaweiToken(b.token[0])&&keys(b.android,['notification'])&&keys(b.android.notification,['title','body','clickAction','importance'])&&alert({title:b.android.notification.title,body:b.android.notification.body})&&b.android.notification.importance==='NORMAL'&&keys(b.android.notification.clickAction,['type'])&&b.android.notification.clickAction.type===3;
  }
  if(r.kind==='vivo_template_send'){
    if(!keys(r,['kind','appId','accessToken','body'])||!validAppIdentifier(r.appId)||!/^\d+$/.test(r.appId)||!bearer(r.accessToken)||typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return false;
    const b=jsonObject(r.body);
    if(!keys(b,['message','options','target'])||!keys(b.message,['templateNotification'])||!keys(b.options,['ttl','sendOnline','appMessageId'])||b.options.ttl!==30||b.options.sendOnline!==true||!UUID_V4.test(b.options.appMessageId)||!keys(b.target,['token'])||!Array.isArray(b.target.token)||b.target.token.length!==1||!validHuaweiToken(b.target.token[0]))return false;
    const n=b.message.templateNotification;
    if(!keys(n,['templateId','templateParams','clickAction'])||!validAppIdentifier(n.templateId)||!keys(n.clickAction,['type'])||n.clickAction.type!==0||!n.templateParams||typeof n.templateParams!=='object'||Array.isArray(n.templateParams)||Object.keys(n.templateParams).length>32)return false;
    return Object.entries(n.templateParams).every(([key,value])=>/^keywords[1-9][0-9]{0,2}$/.test(key)&&typeof value==='string'&&Buffer.byteLength(value)<=1024);
  }
  if(r.kind==='oppo_auth')return keys(r,['kind','appKey','timestamp','sign'])&&validAppIdentifier(r.appKey)&&timestamp(r.timestamp)&&typeof r.sign==='string'&&/^[0-9a-f]{64}$/.test(r.sign);
  if(r.kind==='oppo_send'){
    if(!keys(r,['kind','authToken','message'])||!bearer(r.authToken)||typeof r.message!=='string'||Buffer.byteLength(r.message)>8192)return false;
    const b=jsonObject(r.message),n=b?.notification;
    return keys(b,['target_type','target_value','verify_registration_id','notification'])&&b.target_type===2&&typeof b.target_value==='string'&&/^[A-Za-z0-9_-]{1,2048}$/.test(b.target_value)&&b.verify_registration_id===true&&keys(n,['app_message_id','style','title','content','click_action_type','off_line','channel_id','category','notify_level'])&&UUID_V4.test(n.app_message_id)&&n.style===1&&boundedText(n.title,50)&&boundedText(n.content,50)&&n.click_action_type===0&&n.off_line===false&&validAppIdentifier(n.channel_id)&&['ACCOUNT','DEVICE_REMINDER','ORDER','TODO'].includes(n.category)&&n.notify_level===1;
  }
  if(r.kind==='xiaomi_send'){
    if(!keys(r,['kind','appSecret','fields'])||!bearer(r.appSecret)||r.appSecret.length>4096||!keys(r.fields,['registration_id','restricted_package_name','title','description','payload','extra.channel_id','extra.notify_effect','extra.only_send_once']))return false;
    const f=r.fields;
    return typeof f.registration_id==='string'&&/^[A-Za-z0-9._:~-]{1,2048}$/.test(f.registration_id)&&validAppIdentifier(f.restricted_package_name)&&/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(f.restricted_package_name)&&boundedText(f.title,49)&&boundedText(f.description,127)&&f.payload==='{}'&&validAppIdentifier(f['extra.channel_id'])&&f['extra.notify_effect']==='1'&&f['extra.only_send_once']==='1'&&Buffer.byteLength(new URLSearchParams(f).toString())<=8192;
  }
  return false;
}
export interface LivePushTransportOptions {
  /** Explicit integration-time opt-in. No environment flag or public API turns this on. */
  enabled?:boolean;
  /** Dependency seams for offline tests, never caller-controlled HTTP arguments. */
  fetchImpl?:typeof fetch;
  connectHttp2?:typeof http2.connect;
  timeoutMs?:number;
}
/** Not registered in any Nest module. Constructor default opens NO network connection. */
export class LivePushTransport implements PushTransport {
  private readonly enabled:boolean;
  private readonly fetchImpl:typeof fetch;
  private readonly connect:typeof http2.connect;
  private readonly timeoutMs:number;
  constructor(options:LivePushTransportOptions={}) {
    this.enabled=options.enabled===true;
    this.fetchImpl=options.fetchImpl || globalThis.fetch;
    this.connect=options.connectHttp2 || http2.connect;
    this.timeoutMs=Number.isSafeInteger(options.timeoutMs) && options.timeoutMs!>0 && options.timeoutMs!<=10000 ? options.timeoutMs! : 10000;
  }
  async execute(request:PushTransportRequest):Promise<PushTransportResponse> {
    // Check gate before any DNS, socket or provider authentication request.
    if (!this.enabled) throw new PushTransportError('disabled');
    if (!validRequest(request)) throw new PushTransportError('invalid_request');
    if(request.kind==='apns')return this.apns(request);
    return this.androidHttp(request);
  }
  private apns(r:Extract<PushTransportRequest,{kind:'apns'}>):Promise<PushTransportResponse> {
    return new Promise((resolve,reject)=>{
      let session:http2.ClientHttp2Session|undefined,stream:http2.ClientHttp2Stream|undefined;
      let settled=false,status=0,size=0,body='';
      const finish=(error?:PushTransportError)=>{
        if(settled)return; settled=true; clearTimeout(timer);
        try {stream?.destroy();}catch{/* never expose low-level errors */}
        try {session?.destroy();}catch{/* always attempt both resource cleanups */}
        if(error)reject(error);else resolve({status,body});
      };
      const timer=setTimeout(()=>finish(new PushTransportError('network')),this.timeoutMs);
      try {
        session=this.connect(APNS_ORIGINS[r.environment],{minVersion:'TLSv1.2',rejectUnauthorized:true});
        session.on('error',()=>finish(new PushTransportError('network')));
        session.on('goaway',()=>finish(new PushTransportError('network')));
        session.on('close',()=>{if(!settled)finish(new PushTransportError('network'));});
        stream=session.request({':method':'POST',':path':`/3/device/${r.deviceToken}`,'content-type':'application/json',authorization:`bearer ${r.authorization}`,'apns-topic':r.topic,'apns-push-type':'alert','apns-priority':'5','apns-expiration':'0','apns-id':r.attemptId});
        stream.setEncoding('utf8');
        stream.on('response',headers=>{const n=Number(headers[':status']);if(Number.isInteger(n)&&n>=100&&n<=599)status=n;});
        stream.on('data',(chunk:string)=>{size+=Buffer.byteLength(chunk);if(size>RESPONSE_LIMIT)finish(new PushTransportError('oversized_response'));else body+=chunk;});
        stream.on('end',()=>finish(status ? undefined : new PushTransportError('network')));
        stream.on('error',()=>finish(new PushTransportError('network')));
        stream.on('aborted',()=>finish(new PushTransportError('network')));
        stream.on('close',()=>{if(!settled)finish(new PushTransportError('network'));});
        stream.end(r.body);
      } catch {finish(new PushTransportError('network'));}
    });
  }
  private async androidHttp(r:Exclude<PushTransportRequest,{kind:'apns'}>):Promise<PushTransportResponse> {
    const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),this.timeoutMs);
    try {
      let url:string,body:string,headers:Record<string,string>;
      if(r.kind==='huawei_auth'||r.kind==='honor_auth'){
        url=r.kind==='huawei_auth'?HUAWEI_OAUTH:HONOR_OAUTH;
        body=new URLSearchParams({grant_type:'client_credentials',client_id:r.clientId,client_secret:r.clientSecret}).toString();
        headers={'content-type':'application/x-www-form-urlencoded'};
      }else if(r.kind==='vivo_oauth'){
        url=`${VIVO_ORIGIN}/v1/oauth2/token`;body=new URLSearchParams({grantType:'client_credentials',clientId:r.clientId,clientSecret:r.clientSecret}).toString();headers={'content-type':'application/x-www-form-urlencoded'};
      }else if(r.kind==='vivo_template_send'){
        url=`${VIVO_ORIGIN}/v1/projects/${encodeURIComponent(r.appId)}/messages:send`;body=r.body;headers={'content-type':'application/json',authorization:`Bearer ${r.accessToken}`,'message-type':'4'};
      }else if(r.kind==='huawei_send'){
        url=`${HUAWEI_SEND}/v1/${encodeURIComponent(r.clientId)}/messages:send`;body=r.body;headers={'content-type':'application/json',authorization:`Bearer ${r.accessToken}`};
      }else if(r.kind==='honor_send'){
        url=`${HONOR_SEND}/api/v1/${encodeURIComponent(r.appId)}/sendMessage`;body=r.body;headers={'content-type':'application/json',authorization:`Bearer ${r.accessToken}`,timestamp:r.timestamp};
      }else if(r.kind==='oppo_auth'){
        url=OPPO_AUTH;body=new URLSearchParams({app_key:r.appKey,timestamp:r.timestamp,sign:r.sign}).toString();headers={'content-type':'application/x-www-form-urlencoded'};
      }else if(r.kind==='oppo_send'){
        url=OPPO_SEND;body=new URLSearchParams({auth_token:r.authToken,message:r.message}).toString();headers={'content-type':'application/x-www-form-urlencoded'};
      }else if(r.kind==='xiaomi_send'){
        url=XIAOMI_SEND;body=new URLSearchParams(r.fields).toString();headers={'content-type':'application/x-www-form-urlencoded',authorization:`key=${r.appSecret}`};
      }else{throw new PushTransportError('invalid_request');}
      const response=await this.fetchImpl(url,{method:'POST',headers,body,redirect:'error',signal:abort.signal});
      if (!Number.isInteger(response.status) || response.status<100 || response.status>599) throw new PushTransportError('network');
      let raw='',size=0;
      const reader=response.body?.getReader();
      if(reader){
        const decoder=new TextDecoder();
        while(true){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>RESPONSE_LIMIT){abort.abort();void reader.cancel().catch(()=>undefined);throw new PushTransportError('oversized_response');}raw+=decoder.decode(next.value,{stream:true});}
        raw+=decoder.decode();
      }
      return {status:response.status,body:raw};
    }catch(error){if(error instanceof PushTransportError)throw error;throw new PushTransportError('network');}
    finally{clearTimeout(timer);}
  }
}
