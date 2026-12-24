import { BadRequestException } from '@nestjs/common';
import { fields, integer, text } from '../../common/utils/input';
import { Session } from './entities/session.entity';

function date(value: unknown, label: string) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/.test(value)) {
    const parsed = new Date(value.replace(' ', 'T'));
    const day = new Date(value.slice(0, 10));
    if (Number.isFinite(parsed.getTime()) && Number.isFinite(day.getTime()) &&
        day.toISOString().slice(0, 10) === value.slice(0, 10)) return parsed;
  }
  throw new BadRequestException(label + '格式不正确');
}

// Validate the merged state so a partial edit cannot leave an enabled event incomplete.
export function sessionInput(value: unknown, previous?: Session): Partial<Session> {
  const input = fields(value, ['name', 'event_date', 'location', 'registration_start', 'registration_end',
    'venue_info', 'roadshow_selection_enabled', 'roadshow_selection_open_at', 'roadshow_slot_minutes',
    'roadshow_halftime_delay_minutes', 'organizer_id']);
  const data = { ...previous, ...input };
  const enabled = data.roadshow_selection_enabled ?? false;
  if (typeof enabled !== 'boolean') throw new BadRequestException('选位开关必须为布尔值');
  const start = data.registration_start == null ? null : date(data.registration_start, '报名开始时间');
  const end = data.registration_end == null ? null : date(data.registration_end, '报名结束时间');
  if (start && end && start >= end) throw new BadRequestException('报名截止时间应晚于开始时间');
  const event = date(data.event_date, '活动时间');
  const open = data.roadshow_selection_open_at == null ? null : date(data.roadshow_selection_open_at, '选位开放时间');
  if (enabled && (!open || open >= event)) throw new BadRequestException('请设置早于活动开始的选位开放时间');
  return {
    name: text(data.name, '场次名称', 128),
    event_date: event.toISOString(),
    location: text(data.location, '活动地点', 256),
    registration_start: start,
    registration_end: end,
    venue_info: text(data.venue_info, '场地信息', 4096, true),
    roadshow_selection_enabled: enabled,
    roadshow_selection_open_at: open,
    roadshow_slot_minutes: integer(data.roadshow_slot_minutes ?? (enabled ? undefined : 5), '每组时长', 1, 60),
    roadshow_halftime_delay_minutes: integer(data.roadshow_halftime_delay_minutes ?? (enabled ? undefined : 60), '中场延后时间', 0, 360),
    organizer_id: data.organizer_id == null ? undefined : integer(data.organizer_id, '主办方编号'),
  };
}
