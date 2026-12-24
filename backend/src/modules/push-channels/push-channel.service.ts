import { ConfigService } from '@nestjs/config';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Optional, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DataSource, LessThan } from 'typeorm';
import { CATALOG, catalog, exact, parseFields, revision, ProviderCatalog } from './push-channel.catalog';
import { PushChannel, PushChannelLog } from './push-channel.entity';
import { PushSecretService } from './push-secret.service';
import { PushTestAdapter } from './push-test.adapter';
export interface PushActor {id:number; role:number; is_guest?:number; status?:number}
@Injectable()
export class PushChannelService {
  constructor(private readonly db: DataSource, private readonly crypto: PushSecretService, @Optional() private readonly config?: ConfigService) {}
  private liveEnabled(){return this.config?.get<string>('PUSH_LIVE_ENABLED')==='true';}
  private owner(actor: PushActor) {
    if (!actor || ![1,2].includes(actor.role) || actor.is_guest || actor.status === 0 || !Number.isSafeInteger(actor.id) || actor.id < 1) throw new ForbiddenException();
    return actor.id;
  }
  private async safe<T>(action: () => Promise<T>): Promise<T> {
    try { return await action(); }
    catch (error) {
      if (error instanceof HttpException) throw error;
      if (error?.code === 'ER_DUP_ENTRY' || error?.driverError?.code === 'ER_DUP_ENTRY') throw new ConflictException('配置或模拟请求已变更，请刷新后重试');
      // QueryFailedError includes SQL parameters. Never rethrow/log it or vendor text.
      throw new ServiceUnavailableException('推送配置服务暂不可用');
    }
  }
  private complete(row: Pick<PushChannel,'fields'|'secret_presence'>, schema: ProviderCatalog) {
    return schema.requiredFields.every(key => Boolean(row.fields[key])) && schema.requiredSecrets.every(key => row.secret_presence[key] === true);
  }
  private publicConfig(row: PushChannel | undefined, schema: ProviderCatalog) {
    const fields = Object.fromEntries(schema.fields.map(key => [key,row?.fields?.[key] || '']));
    const hasSecrets = Object.fromEntries(schema.secretFields.map(key => [key,row?.secret_presence?.[key] === true]));
    return {provider:schema.provider,mode:row?.mode || 'disabled',revision:row?.revision || 0,fields,hasSecrets,
      configured:row ? this.complete(row,schema) : false,live_send_available:this.liveEnabled(),updated_at:row?.updated_at || null};
  }
  private publicLog(row: PushChannelLog) {
    return {id:row.id,provider:row.provider,operation:row.operation,status:row.status,code:row.code,config_revision:row.config_revision,created_at:row.created_at,simulated:row.operation === 'dry_run'};
  }
  list(actor: PushActor) {
    const owner = this.owner(actor);
    return this.safe(async () => {
      const rows = await this.db.getRepository(PushChannel).find({where:{organizer_id:owner}});
      return {providers:CATALOG,configs:CATALOG.map(schema => this.publicConfig(rows.find(row => row.provider === schema.provider),schema)),live_send_available:this.liveEnabled()};
    });
  }
  update(providerValue: string, input: unknown, actor: PushActor) {
    const owner = this.owner(actor), schema = catalog(providerValue);
    const raw = exact(input,['revision','mode','fields','secrets']);
    const expected = revision(raw.revision,true);
    if (raw.mode !== 'disabled' && raw.mode !== 'dry_run' && raw.mode !== 'live') throw new BadRequestException('运行模式不正确');
    if(raw.mode==='live'&&!this.liveEnabled())throw new ForbiddenException('真实推送全局开关未启用');
    const mode = raw.mode;
    const fields = parseFields(raw.fields,schema);
    // Validate all supplied secret keys even when the stored revision differs.
    if (raw.secrets !== undefined) exact(raw.secrets,schema.secretFields);
    return this.safe(() => this.db.transaction('READ COMMITTED',async manager => {
      const repo = manager.getRepository(PushChannel), logs = manager.getRepository(PushChannelLog);
      const row = await repo.createQueryBuilder('c').addSelect('c.secrets_ciphertext')
        .where('c.organizer_id = :owner AND c.provider = :provider',{owner,provider:schema.provider}).setLock('pessimistic_write').getOne();
      if ((row?.revision || 0) !== expected) throw new ConflictException('配置已变更，请刷新后重试');
      let ciphertext = row?.secrets_ciphertext || null;
      let presence = row?.secret_presence || {};
      if (raw.secrets !== undefined && Object.keys(raw.secrets as object).length) {
        // Full replacement/explicit clear can recover a disabled channel after key loss.
        // Partial edits must authenticate/decrypt the existing envelope first.
        const replacesAll = schema.secretFields.every(key => Object.prototype.hasOwnProperty.call(raw.secrets,key));
        const existing = replacesAll ? {} : this.crypto.decrypt(ciphertext,owner,schema.provider);
        const secrets = this.crypto.merge(raw.secrets,existing,schema);
        ciphertext = Object.keys(secrets).length ? this.crypto.encrypt(secrets,owner,schema.provider) : null;
        presence = Object.fromEntries(schema.secretFields.map(key => [key,Boolean(secrets[key])]));
      }
      const next = repo.create({...row,organizer_id:owner,provider:schema.provider,mode,fields,secrets_ciphertext:ciphertext,secret_presence:presence,revision:expected+1});
      if (mode !== 'disabled' && !this.complete(next,schema)) throw new BadRequestException('请先补齐本地模拟所需配置');
      const saved = await repo.save(next);
      await logs.save(logs.create({organizer_id:owner,provider:schema.provider,operation:'config_updated',status:mode === 'disabled' ? 'saved_disabled' : mode==='live' ? 'saved_live' : 'saved_dry_run',code:'CONFIG_SAVED',config_revision:saved.revision,idempotency_key:null,scenario:null}));
      return this.publicConfig(saved,schema);
    }));
  }
  dryRun(providerValue: string, input: unknown, actor: PushActor) {
    const owner = this.owner(actor), schema = catalog(providerValue);
    const raw = exact(input,['revision','scenario','idempotencyKey']);
    const expected = revision(raw.revision);
    if (raw.scenario !== 'accepted' && raw.scenario !== 'rejected') throw new BadRequestException('模拟场景不正确');
    if (typeof raw.idempotencyKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(raw.idempotencyKey)) throw new BadRequestException('幂等键必须为小写UUIDv4');
    const scenario = raw.scenario, key = raw.idempotencyKey;
    return this.safe(() => this.db.transaction('READ COMMITTED',async manager => {
      const repo = manager.getRepository(PushChannel), logs = manager.getRepository(PushChannelLog);
      // Serialize same-channel config updates and simulations; no provider/network call exists.
      const row = await repo.findOne({where:{organizer_id:owner,provider:schema.provider},lock:{mode:'pessimistic_write'}});
      if (!row) throw new NotFoundException('推送通道尚未配置');
      const previous = await logs.findOne({where:{organizer_id:owner,idempotency_key:key}});
      if (previous) {
        if (previous.provider !== schema.provider || previous.config_revision !== expected || previous.scenario !== scenario) throw new ConflictException('幂等键已用于不同模拟请求');
        return this.publicLog(previous);
      }
      if (row.revision !== expected) throw new ConflictException('配置已变更，请刷新后重试');
      if (row.mode !== 'dry_run' || !this.complete(row,schema)) throw new ConflictException('当前配置未开放本地模拟');
      const result = new PushTestAdapter().run(scenario);
      const log = await logs.save(logs.create({organizer_id:owner,provider:schema.provider,operation:'dry_run',...result,config_revision:expected,idempotency_key:key,scenario}));
      return this.publicLog(log);
    }));
  }
  logs(input: unknown, actor: PushActor) {
    const owner = this.owner(actor), raw = exact(input,['before']);
    if (raw.before !== undefined && (typeof raw.before !== 'string' || !/^[1-9][0-9]{0,9}$/.test(raw.before) || Number(raw.before)>2147483647)) throw new BadRequestException('日志游标不正确');
    return this.safe(async () => {
      const rows = await this.db.getRepository(PushChannelLog).find({where:{organizer_id:owner,...(raw.before ? {id:LessThan(Number(raw.before))} : {})},order:{id:'DESC'},take:51});
      const items = rows.slice(0,50);
      return {items:items.map(row=>this.publicLog(row)),nextBefore:rows.length>50 ? items[49].id : null};
    });
  }
}
