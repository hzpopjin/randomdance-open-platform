import { Body, Controller, Get, Header, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRole } from '../users/entities/user.entity';
import { PushActor, PushChannelService } from './push-channel.service';
@UseGuards(AuthGuard('jwt'),RolesGuard)
@Roles(UserRole.ADMIN,UserRole.ORGANIZER)
@Controller('admin/push-channels')
export class PushChannelController {
  constructor(private readonly service: PushChannelService) {}
  @Header('Cache-Control','no-store')
  @Get() list(@CurrentUser() actor: PushActor) {return this.service.list(actor);}
  @Header('Cache-Control','no-store')
  @Get('logs') logs(@Query() query: unknown,@CurrentUser() actor: PushActor) {return this.service.logs(query,actor);}
  @Header('Cache-Control','no-store')
  @Put(':provider') update(@Param('provider') provider: string,@Body() body: unknown,@CurrentUser() actor: PushActor) {return this.service.update(provider,body,actor);}
  @Header('Cache-Control','no-store')
  @Post(':provider/dry-run') dryRun(@Param('provider') provider: string,@Body() body: unknown,@CurrentUser() actor: PushActor) {return this.service.dryRun(provider,body,actor);}
}
