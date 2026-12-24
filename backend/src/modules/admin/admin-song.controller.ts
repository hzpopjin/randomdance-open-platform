import { Body, Controller, StreamableFile, Get, Param, Patch, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AUDIO_MAX_BYTES } from '../../common/constants/upload';
import { SkipResponseWrap } from '../../common/decorators/skip-response-wrap.decorator';
import { parseWorkbook } from '../songs/catalog-workbook';
import { option, param } from '../../common/utils/input';
import { UserRole } from '../users/entities/user.entity';
import { SongService } from '../songs/song.service';
import { CatalogMediaService } from '../songs/catalog-media.service';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('studio/tracks')
export class AdminSongController {
  constructor(private catalog: SongService, private media: CatalogMediaService) {}

  @Get()
  list(@Query() query: unknown) { return this.catalog.list(query, true); }

  @Post()
  create(@Body() body: unknown) { return this.catalog.create(body); }

  @Get('sheet')
  @SkipResponseWrap()
  async sheet(@Query('kind') kind?: string) {
    const value = option(kind ?? 'active', ['blank', 'active'] as const, '表格类型');
    return new StreamableFile(await this.catalog.workbook(value === 'blank'), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="catalog-${value}.xlsx"`,
    });
  }

  @Post('sheet')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 1024 * 1024, files: 1, fields: 0 } }))
  parse(@UploadedFile() file: Express.Multer.File) { return parseWorkbook(file?.buffer); }

  @Post('import')
  import(@Body() body: unknown) { return this.catalog.importBatch(body); }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: unknown) { return this.catalog.update(param(id), body); }

  @Patch(':id/visibility')
  archive(@Param('id') id: string, @Body() body: unknown) { return this.catalog.archive(param(id), body); }

  @Put(':id/terms')
  terms(@Param('id') id: string, @Body() body: unknown) { return this.catalog.reviseTerms(param(id), body); }

  @Put(':id/audio/:key')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: AUDIO_MAX_BYTES, files: 1, fields: 1 } }))
  upload(@Param('id') id: string, @Param('key') key: string,
         @Body('version') version: string, @UploadedFile() file: Express.Multer.File) {
    return this.media.replace(param(id), key, param(version, '版本'), file);
  }
}
