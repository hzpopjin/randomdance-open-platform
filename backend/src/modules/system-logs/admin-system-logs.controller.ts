import { Controller, Get, Delete, Param, Query, Body, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { fields, items, integer, param, text } from '../../common/utils/input';
import { BadRequestException } from '@nestjs/common';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { SystemLogService } from './system-log.service';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/system-logs')
export class AdminSystemLogsController {
  constructor(private logService: SystemLogService) {}

  @Get()
  findAll(@Query() query: unknown) {
    const data = fields(query, ['page', 'page_size', 'level', 'type', 'keyword']);
    return this.logService.findAll({
      page: param(data.page ?? '1', '页码', 100000),
      page_size: param(data.page_size ?? '10', '每页数量', 100),
      level: text(data.level, '级别', 16, true), type: text(data.type, '类型', 32, true),
      keyword: text(data.keyword, '关键词', 128, true),
    });
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.logService.findOne(param(id, '日志编号', Number.MAX_SAFE_INTEGER));
  }

  @Delete('batch')
  batchRemove(@Body() body: unknown) {
    return this.logService.batchRemove(items(fields(body, ['ids']).ids, '编号', 100, 1)
      .map(id => integer(id, '日志编号', 1, Number.MAX_SAFE_INTEGER)));
  }

  @Delete('clear')
  clearAll() {
    return this.logService.clearAll();
  }

  @Delete('clear-filtered')
  clearByFilter(@Body() body: unknown) {
    const data = fields(body, ['level', 'type']);
    const level = text(data.level, '级别', 16, true);
    const type = text(data.type, '类型', 32, true);
    if (!level && !type) throw new BadRequestException('请至少指定一项清理条件');
    return this.logService.clearByFilter({ level, type });
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.logService.remove(param(id, '日志编号', Number.MAX_SAFE_INTEGER));
  }
}
