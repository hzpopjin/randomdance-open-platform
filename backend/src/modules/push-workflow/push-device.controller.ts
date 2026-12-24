import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PushActor } from '../push-channels/push-channel.service';
import { PushDeviceService } from './push-device.service';

@UseGuards(AuthGuard('jwt'))
@Controller('push-devices')
export class PushDeviceController {
  constructor(private readonly service: PushDeviceService) {}
  @Header('Cache-Control', 'no-store')
  @Post() enroll(@Body() body: unknown, @CurrentUser() actor: PushActor) { return this.service.enroll(body, actor); }
  @Header('Cache-Control', 'no-store')
  @Get() list(@CurrentUser() actor: PushActor) { return this.service.list(actor); }
  @Header('Cache-Control', 'no-store')
  @Get('channels') channels(@Query() query: unknown, @CurrentUser() actor: PushActor) { return this.service.channels(query, actor); }
  @Header('Cache-Control', 'no-store')
  @Post(':id/confirm') confirm(@Param('id') id: string, @Body() body: unknown, @CurrentUser() actor: PushActor) { return this.service.confirm(id, body, actor); }
  @Header('Cache-Control', 'no-store')
  @Post(':id/withdraw') withdraw(@Param('id') id: string, @Body() body: unknown, @CurrentUser() actor: PushActor) { return this.service.withdraw(id, body, actor); }
}
