import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { Repository, In } from 'typeorm';
import { fields, integer, items, option, param, text } from '../../common/utils/input';
import { ClientEvent } from './entities/client-event.entity';

const areas = ['catalog', 'request', 'registration', 'lineup', 'media', 'site'] as const;

@Injectable()
export class ClientEventsService {
  constructor(@InjectRepository(ClientEvent) private events: Repository<ClientEvent>) {}

  async create(userId: number, body: unknown) {
    const data = fields(body, ['area', 'platform', 'result']);
    const event = await this.events.save(this.events.create({
      event_id: randomUUID(),
      auth_user_id: userId,
      event_type: option(data.area, areas, '功能'),
      result: option(data.result, ['ok', 'cancel', 'error'] as const, '结果'),
      platform: option(data.platform ?? 'web', ['web', 'ios', 'android', 'desktop'] as const, '平台'),
    }));
    return { eventId: event.event_id };
  }

  async findAll(query: unknown) {
    const data = fields(query, ['page', 'page_size', 'event_type', 'keyword']);
    const page = param(data.page ?? '1', '页码', 100000);
    const page_size = param(data.page_size ?? '10', '每页数量', 100);
    const qb = this.events.createQueryBuilder('e');
    if (data.event_type) qb.andWhere('e.event_type = :type', { type: option(data.event_type, areas, '功能') });
    const keyword = text(data.keyword, '关键词', 64, true);
    if (keyword) qb.andWhere('(LOCATE(:keyword, e.event_id) > 0 OR LOCATE(:keyword, e.event_type) > 0)', { keyword });
    const [list, total] = await qb.orderBy('e.received_at', 'DESC').addOrderBy('e.id', 'DESC')
      .skip((page - 1) * page_size).take(page_size).getManyAndCount();
    return { list, total, page, page_size };
  }

  async findOne(id: number) {
    const row = await this.events.findOneBy({ id });
    if (!row) throw new NotFoundException('记录不存在');
    return row;
  }

  async remove(id: number) {
    const result = await this.events.delete(id);
    if (!result.affected) throw new NotFoundException('记录不存在');
    return { id };
  }

  async batchRemove(body: unknown) {
    const ids = items(fields(body, ['ids']).ids, '编号', 100, 1).map(id => integer(id, '编号'));
    const result = await this.events.delete({ id: In(ids) });
    return { affected: result.affected };
  }
}
