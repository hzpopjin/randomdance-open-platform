/** Internal reference interfaces. None is a public HTTP request DTO or a permission grant. */
export type AndroidProvider='huawei'|'oppo'|'vivo'|'xiaomi'|'honor';
export type SupportedPushProvider = 'apns_sandbox' | 'apns_production' | AndroidProvider;
export type PushOutcomeState = 'not_sent' | 'provider_accepted' | 'provider_rejected' | 'delivery_unknown';
export interface PushOutcome { state: PushOutcomeState; code: string; retryAutomatically: false; invalidToken: boolean }
export interface AlertContent { title: string; body: string }
export interface ApnsCredentials { teamId: string; keyId: string; bundleId: string; authKey: string }
export interface HuaweiCredentials { appId: string; packageName: string; appSecret: string; channelId?: string }
export interface AdapterBaseInput {
  organizerId: number; configRevision: number; attemptId: string; deviceToken: string; content: AlertContent;
}
export interface ApnsAdapterInput extends AdapterBaseInput { provider: 'apns_sandbox' | 'apns_production'; credentials: ApnsCredentials }
export interface HuaweiAdapterInput extends AdapterBaseInput { provider: 'huawei'; credentials: HuaweiCredentials }
export interface AndroidCredentials {appId:string;packageName:string;appSecret:string;appKey?:string;channelId?:string;category?:string;templateId?:string}
export interface AndroidAdapterInput<P extends AndroidProvider=AndroidProvider> extends AdapterBaseInput {provider:P;credentials:AndroidCredentials;vivoTemplate?:{templateId:string;templateParams:Record<string,string>}}
export type AdapterInput = ApnsAdapterInput | AndroidAdapterInput;
export type PushTransportRequest =
  | {kind:'apns'; environment:'sandbox'|'production'; deviceToken:string; authorization:string; topic:string; attemptId:string; body:string}
  | {kind:'huawei_auth'; clientId:string; clientSecret:string}
  | {kind:'huawei_send'; clientId:string; accessToken:string; body:string}
  | {kind:'oppo_auth';appKey:string;timestamp:string;sign:string}
  | {kind:'oppo_send';authToken:string;message:string}
  | {kind:'vivo_oauth';clientId:string;clientSecret:string}
  | {kind:'vivo_template_send';appId:string;accessToken:string;body:string}
  | {kind:'xiaomi_send';appSecret:string;fields:Record<string,string>}
  | {kind:'honor_auth';clientId:string;clientSecret:string}
  | {kind:'honor_send';appId:string;accessToken:string;timestamp:string;body:string};
export interface PushTransportResponse {status:number; body:string}
export interface PushTransport { execute(request:PushTransportRequest):Promise<PushTransportResponse> }
export class PushTransportError extends Error {
  constructor(readonly kind:'disabled'|'invalid_request'|'network'|'oversized_response') {super(`PUSH_TRANSPORT_${kind.toUpperCase()}`); this.name='PushTransportError';}
}
export const outcome = (state:PushOutcomeState,code:string,invalidToken=false):PushOutcome => ({state,code,retryAutomatically:false,invalidToken});
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function validBase(input:AdapterBaseInput):boolean {
  return !!input && Number.isSafeInteger(input.organizerId) && input.organizerId>0 && Number.isSafeInteger(input.configRevision) && input.configRevision>0
    && typeof input.attemptId==='string' && UUID_V4.test(input.attemptId) && !!input.content
    && typeof input.content.title==='string' && input.content.title.trim().length>0 && input.content.title.length<=120
    && typeof input.content.body==='string' && input.content.body.trim().length>0 && input.content.body.length<=2000;
}
// Local defensive caps, not assertions that vendor token lengths can never change.
export function validApnsToken(token:unknown):token is string {return typeof token==='string' && token.length>=2 && token.length<=1024 && token.length%2===0 && /^[0-9a-f]+$/i.test(token);}
export function validHuaweiToken(token:unknown):token is string {return typeof token==='string' && token.length>0 && token.length<=2048 && /^[A-Za-z0-9._:-]+$/.test(token);}
export function validAppIdentifier(value:unknown):value is string {return typeof value==='string' && value.length>0 && value.length<=128 && value!=='.' && value!=='..' && /^[A-Za-z0-9._-]+$/.test(value);}
export function jsonObject(body:string):Record<string,unknown>|null {
  try {const value=JSON.parse(body);return value && typeof value==='object' && !Array.isArray(value) ? value : null;} catch{return null;}
}
