import { Controller, Get, Param, Query } from '@nestjs/common';
import { param } from '../../common/utils/input';
import { SessionService } from './session.service';

@Controller('sessions')
export class SessionController {
  constructor(private sessionService: SessionService) {}

  @Get()
  findAll(@Query('organizer_id') organizerId?: string) {
    return this.sessionService.findAllPublic(organizerId === undefined ? undefined : param(organizerId, '主办方编号'));
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.sessionService.findOne(param(id));
  }
}
