import { Controller, Get, Headers, Param, Query, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Response } from 'express';
import { SkipResponseWrap } from '../../common/decorators/skip-response-wrap.decorator';
import { param } from '../../common/utils/input';
import { SongService } from './song.service';
import { CatalogMediaService } from './catalog-media.service';

@UseGuards(AuthGuard('jwt'))
@Controller('catalog')
export class CatalogController {
  constructor(private catalog: SongService, private media: CatalogMediaService) {}

  @Get('tracks')
  browse(@Query() query: unknown) { return this.catalog.list(query); }

  @Get('artists')
  artists() { return this.catalog.artists(); }

  @Get('tracks/:id/audio/:key')
  @SkipResponseWrap()
  audio(@Param('id') id: string, @Param('key') key: string, @Headers('range') range: string,
        @Res({ passthrough: true }) response: Response) {
    return this.media.read(param(id), key, range, response);
  }
}
