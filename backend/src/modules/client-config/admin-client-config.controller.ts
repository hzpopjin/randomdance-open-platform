import { Controller, Put, Body, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { ClientConfigService } from './client-config.service';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('studio/appearance')
export class AdminClientConfigController {
  constructor(private service: ClientConfigService) {}

  @Put()
  change(@Body() body: unknown) { return this.service.change(body); }
}
