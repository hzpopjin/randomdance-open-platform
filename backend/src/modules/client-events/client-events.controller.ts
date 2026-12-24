import { Controller, Post, Body, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ClientEventsService } from './client-events.service';

@UseGuards(AuthGuard('jwt'))
@Controller('signals')
export class ClientEventsController {
  constructor(private service: ClientEventsService) {}

  @Post()
  create(@CurrentUser('id') user: number, @Body() body: unknown) {
    return this.service.create(user, body);
  }
}
