import { Controller, Get } from '@nestjs/common';
import { ClientConfigService } from './client-config.service';

@Controller('appearance')
export class ClientConfigController {
  constructor(private service: ClientConfigService) {}

  @Get()
  get() { return this.service.appearance(); }
}
