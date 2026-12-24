import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SystemLog } from './entities/system-log.entity';
import { Request } from 'express';

@Injectable()
export class SystemLogService {
  private pending = new Set<Promise<unknown>>();

  async onModuleDestroy() {
    await Promise.allSettled([...this.pending]);
  }

  constructor(@InjectRepository(SystemLog) private logRepo: Repository<SystemLog>) {}

  async createFromRequest(req: Request, data: {
    level: string; type: string; status_code?: number; business_code?: number;
    message: string; duration_ms?: number; response_payload?: any; error_stack?: string;
  }) {
    // Draft text, previews and push credentials may contain sensitive information. Never persist
    // their request/response/query/error payloads, including validation failures.
    let path = (req.originalUrl || req.url || '').split('?')[0];
    try { path = decodeURIComponent(path); } catch { /* retain literal path */ }
    if (/\/(?:admin\/(?:notification-drafts|push-channels|push-deliveries)|push-devices)(?:\/|$)/i.test(path)) return;
    // Never store input, file contents, personal details or SQL from private operations.
    try {
      const log = this.logRepo.create({
        level: data.level,
        type: data.type,
        method: req.method,
        path: path.substring(0, 512),
        status_code: data.status_code,
        business_code: data.business_code,
        message: (data.message || '').substring(0, 512),
        duration_ms: data.duration_ms,
        ip: req.ip || '',
        user_agent: (req.headers['user-agent'] || '').substring(0, 512),
        user_id: (req as any).user?.id ? String((req as any).user.id) : null,
        request_id: null,
        query_payload: null,
        request_payload: null,
        response_payload: null,
        error_stack: null,
      });
      const write = Promise.resolve(this.logRepo.save(log));
      this.pending.add(write);
      try { await write; } finally { this.pending.delete(write); }
    } catch (err) {
      console.error('Failed to save system log');
    }
  }

  async findAll(params: { page?: number; page_size?: number; level?: string; type?: string; keyword?: string }) {
    const page = Number(params.page || 1);
    const pageSize = Number(params.page_size || 10);
    const qb = this.logRepo.createQueryBuilder('l');
    if (params.level) qb.andWhere('l.level = :level', { level: params.level });
    if (params.type) qb.andWhere('l.type = :type', { type: params.type });
    if (params.keyword) {
      qb.andWhere('(l.message LIKE :kw OR l.path LIKE :kw)', { kw: `%${params.keyword}%` });
    }
    const [list, total] = await qb.orderBy('l.created_at', 'DESC')
      .skip((page - 1) * pageSize).take(pageSize).getManyAndCount();
    return { list, total, page, page_size: pageSize };
  }

  async findOne(id: number) {
    return this.logRepo.findOne({ where: { id } });
  }

  async remove(id: number) {
    await this.logRepo.delete(id);
    return { id };
  }

  async batchRemove(ids: number[]) {
    const result = await this.logRepo.delete(ids);
    return { affected: result.affected || 0 };
  }

  async clearAll() {
    await this.logRepo.createQueryBuilder().delete().execute();
    return { cleared: true };
  }

  async clearByFilter(filter: { level?: string; type?: string }) {
    const qb = this.logRepo.createQueryBuilder().delete();
    if (filter.level) qb.andWhere('level = :level', { level: filter.level });
    if (filter.type) qb.andWhere('type = :type', { type: filter.type });
    const result = await qb.execute();
    return { affected: result.affected || 0 };
  }
}
