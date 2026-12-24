import { createHash } from 'node:crypto';
import { PushOutcome, outcome } from './push-adapter.types';
export interface VendorAuth {token:string;expiresAt:number}
export function authCacheKey(values:unknown[]):string{return createHash('sha256').update(JSON.stringify(values)).digest('hex');}
export function validBearer(value:unknown):value is string{return typeof value==='string'&&value.length>0&&value.length<=8192&&/^[\x21-\x7e]+$/.test(value);}
/** Bounded per-instance, memory-only auth cache; caller includes owner/provider/revision/material fingerprint. */
export class VendorTokenCache {
 private entries=new Map<string,VendorAuth & {cachedAt:number}>();private pending=new Map<string,Promise<VendorAuth|PushOutcome>>();
 constructor(private readonly now:()=>number=Date.now,private readonly limit=128){}
 async get(key:string,issue:()=>Promise<VendorAuth|PushOutcome>):Promise<VendorAuth|PushOutcome>{
  const now=this.now();if(!Number.isFinite(now)||now<0)return outcome('not_sent','AUTH_CLOCK_INVALID');
  for(const [id,entry]of this.entries)if(entry.expiresAt<=now || now<entry.cachedAt)this.entries.delete(id);
  const entry=this.entries.get(key);if(entry){this.entries.delete(key);this.entries.set(key,entry);return entry;}
  const pending=this.pending.get(key);if(pending)return pending;
  if(this.pending.size>=this.limit)return outcome('not_sent','AUTH_CAPACITY');
  const run=Promise.resolve().then(issue).catch(()=>outcome('not_sent','AUTH_UNAVAILABLE'));this.pending.set(key,run);
  try{const result=await run;if('token'in result){if(!validBearer(result.token)||!Number.isFinite(result.expiresAt)||result.expiresAt<=this.now())return outcome('not_sent','AUTH_RESPONSE_INVALID');while(this.entries.size>=this.limit)this.entries.delete(this.entries.keys().next().value!);this.entries.set(key,{...result,cachedAt:this.now()});}return result;}finally{this.pending.delete(key);}
 }
}
