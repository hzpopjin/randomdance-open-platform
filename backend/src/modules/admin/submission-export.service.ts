import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { ScopeUser } from '../../common/utils/organizer-scope';
import { LineupService } from './lineup.service';
import { LineupRow } from './lineup';

const names = { kpop: 'KPOP', home: '宅舞', other: '其他', unclassified: '未分类' };
const states = { automatic: '自动采用', confirmed: '已确认', pending: '待确认' };
const approvals = { pending: '待审核', approved: '已收录', rejected: '已拒绝' };

export const EXPORT_KINDS = ['all', 'standard', 'home'] as const;
type ExportKind = typeof EXPORT_KINDS[number];
type Snapshot = Awaited<ReturnType<LineupService['snapshot']>>;

function sheet(book: ExcelJS.Workbook, name: string, headers: string[]) {
  const ws = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF155B78' } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  ws.columns.forEach((col, i) => {
    col.width = /参考|备注|说明|原因|歌名/.test(headers[i]) ? 36 : 18;
    col.alignment = { vertical: 'middle', wrapText: true };
  });
  return ws;
}

export function workbook(snapshot: Snapshot, kind: ExportKind) {
  const matches = (category: string) => kind === 'all' || (kind === 'home') === (category === 'home');
  const wb = new ExcelJS.Workbook();
  const play = sheet(wb, '待播清单', ['序号', '分类', '歌名', '歌手', '最终段落', '段落说明', '已收录票数', '确定方式', '本地曲目编号', '段落标识']);
  const pending = sheet(wb, '待确认', ['分类', '歌名', '歌手', '已收录票数', '原因']);
  const counts = sheet(wb, '段落统计', ['分类', '歌名', '歌手', '所选段落', '段落说明', '票数', '当前可用', '最终状态', '最终段落']);
  const detail = sheet(wb, '逐条投稿', ['投稿编号', '审核状态', '原分类', '当前分类', '歌名', '歌手', '原选段落', '原段落说明', '参考原文', '备注原文', '来源', '最终状态', '最终段落', '最终段落说明', '投稿时间', '汇总分类']);
  const lookup = new Map<number, LineupRow>();
  for (const { row, lines } of snapshot.groups) {
    lines.forEach(line => lookup.set(line.id, row));
    if (!matches(row.category)) continue;
    const base = [names[row.category], row.title, row.artist];
    const final = row.selected;
    if (final) play.addRow([play.rowCount, ...base, final.name, final.caption, row.count, states[row.state], row.trackId ?? '手填', final.key]);
    else pending.addRow([...base, row.count, row.reason]);
    for (const vote of row.votes) {
      counts.addRow([...base, vote.name, vote.caption, vote.count, vote.available ? '是' : '否', states[row.state], final?.name ?? '']);
    }
  }
  for (const form of snapshot.submissions) for (const line of form.songs) {
    const row = lookup.get(line.id);
    // Keep each approved vote in the same download as its playback group.
    const category = row?.category ?? line.category;
    if (!matches(category)) continue;
    // Raw user strings remain string cells (never formulas, hyperlinks or HTML).
    detail.addRow([form.id, approvals[form.status], names[line.original_category], names[line.category],
      line.song_name, line.artist_name, line.clip_name, line.clip_caption, line.reference, line.note,
      line.song_id ? '曲库' : '手填', row ? states[row.state] : '未计入', row?.selected?.name ?? '',
      row?.selected?.caption ?? '', form.created_at, names[category]]);
  }
  return wb;
}

@Injectable()
export class SubmissionExportService {
  constructor(private lineup: LineupService) {}

  async build(eventId: number, kind: ExportKind, actor: ScopeUser) {
    const snapshot = await this.lineup.snapshot(eventId, actor);
    const buffer = await workbook(snapshot, kind).xlsx.writeBuffer();
    return { buffer: Buffer.from(buffer), filename: `lineup-${eventId}-${kind}.xlsx` };
  }
}
