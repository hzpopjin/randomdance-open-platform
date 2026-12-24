import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { Song, Style } from './entities/song.entity';
import { parseTrack } from './catalog';

const titles = ['歌名', '歌手', '分类', '关联词', '歌曲别名', '全曲文件名', '副歌文件名'];
const names = { kpop: 'KPOP', home: '宅舞', other: '其他' };
const error = (value: string) => new BadRequestException(value);

export async function catalogWorkbook(tracks: Song[]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('曲库', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = titles.map(header => ({ header, width: 28 }));
  sheet.autoFilter = 'A1:G1';
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EEFA' } };
  const info = book.addWorksheet('填写说明');
  info.getColumn(1).width = 98;
  for (const line of [
    '在第一张表中逐行添加歌曲，每次最多 200 行。保留表头，勿使用公式、超链接或合并单元格。',
    '歌名和歌手必填。分类可填 KPOP、宅舞、其他，多项用逗号分隔，首项用于投稿归类。',
    '仅新增曲目。与库内或本次清单重复的曲目会阻止整批写入，已有曲目请在曲库中编辑。',
    '文件名可选。填写后请在页面选择对应的 MP3 或 FLAC，名称需包含扩展名，不要填写目录。',
    '导出的是可选曲目的基础资料。共享别名、段落、音频和文件存储位置不随表格导出。',
  ]) info.addRow([line]);
  for (const track of tracks) {
    sheet.addRow([track.title, track.artist, track.styles.map(s => names[s]).join(','), track.topic, track.aliases.join(','), '', '']);
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function validateArchive(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes);
  const files = Object.values(zip.files).filter(file => !file.dir);
  if (!zip.file('xl/workbook.xml') || files.length > 80) throw error('请使用简洁的曲库工作簿');
  // Bound actual expanded bytes before handing the archive to the Excel parser.
  let size = 0;
  for (const item of files) {
    if (!/\.(xml|rels)$/i.test(item.name) || /^xl\/(externalLinks|drawings)\//i.test(item.name)) {
      throw error('工作簿不允许宏、外链或嵌入文件');
    }
    const relationships: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const stream = item.nodeStream();
      stream.on('error', reject).on('end', resolve);
      stream.on('data', chunk => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) {
          stream.pause();
          reject(error('工作簿展开后过大，请分批导入'));
          return;
        }
        if (item.name.endsWith('.rels')) relationships.push(chunk);
      });
    });
    if (/TargetMode\s*=\s*["']External["']/i.test(Buffer.concat(relationships).toString('utf8'))) {
      throw error('请移除工作簿中的外部链接');
    }
  }
}

const values = (s: string) => s.split(/[,，]/).map(value => value.trim()).filter(Boolean);

function parseStyle(text: string): Style {
  if (/^kpop$/i.test(text)) return 'kpop';
  if (/^(home|宅舞)$/i.test(text)) return 'home';
  if (/^(other|其他)$/i.test(text)) return 'other';
  throw error('分类应为 KPOP、宅舞、其他或空白');
}

function filename(value: string) {
  if (value && (value.length > 200 || /[/\\:\x00-\x1f]/.test(value) || !/\.(mp3|flac)$/i.test(value))) {
    throw error('请填写带扩展名的 MP3 或 FLAC 文件名，不能包含路径');
  }
  return value;
}

function rowValues(row: ExcelJS.Row) {
  if (row.cellCount > titles.length) throw error('请保留模板列，不要附加其他字段');
  return titles.map((_, index) => {
    const cell = row.getCell(index + 1);
    if (cell.isMerged || ![ExcelJS.ValueType.Null, ExcelJS.ValueType.String, ExcelJS.ValueType.Number].includes(cell.type)) {
      throw error('只支持纯文本或数字单元格');
    }
    return cell.text.trim();
  });
}

export async function parseWorkbook(bytes: Buffer) {
  try {
    if (!bytes?.length || bytes.length > 1024 * 1024) throw error('请选择 1 MB 以内的 XLSX 模板');
    await validateArchive(bytes);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes);
    for (const ws of book.worksheets) {
      ws.eachRow(row => row.eachCell(cell => {
        if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Hyperlink) {
          throw error('请移除工作簿中的公式和超链接');
        }
      }));
    }
    const sheet = book.worksheets[0];
    if (!sheet || rowValues(sheet.getRow(1)).some((value, i) => value !== titles[i])) throw error('表头错误，请下载曲库模板');
    if (sheet.rowCount > 201 || sheet.rowCount < 2) throw error('每次导入 1 至 200 行曲目');
    const rows = [];
    for (let i = 2; i <= sheet.rowCount; i++) {
      try {
        const [title, artist, category, topic, aliases, full, hook] = rowValues(sheet.getRow(i));
        if (![title, artist, category, topic, aliases, full, hook].some(Boolean)) continue;
        const track = { title, artist, styles: values(category).map(parseStyle), topic, aliases: values(aliases) };
        parseTrack(track);
        rows.push({ track, full: filename(full), hook: filename(hook) });
      } catch (reason) {
        if (reason instanceof BadRequestException) throw error(`第 ${i} 行：${reason.message}`);
        throw reason;
      }
    }
    if (!rows.length) throw error('没有可导入的曲目');
    return { rows };
  } catch (reason) {
    if (reason instanceof BadRequestException) throw reason;
    throw error('工作簿无法读取，请下载模板重新填写');
  }
}
