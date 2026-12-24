import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { fields, option } from '../../common/utils/input';
import { ClientConfig } from './entities/client-config.entity';

const KEY = 'public-appearance';
const THEMES = ['ocean', 'iris', 'forest'] as const;

@Injectable()
export class ClientConfigService {
  constructor(@InjectRepository(ClientConfig) private configRepo: Repository<ClientConfig>) {}

  async appearance() {
    const config = await this.configRepo.findOneBy({ config_key: KEY });
    const theme = config?.config_value?.theme;
    return { theme: THEMES.some(value => value === theme) ? theme : 'ocean' };
  }

  async change(body: unknown) {
    const theme = option(fields(body, ['theme']).theme, THEMES, '站点配色');
    // MySQL returns no generated id on a no-op update. Do not hydrate an insert result.
    await this.configRepo.createQueryBuilder().insert().into(ClientConfig)
      .values({ config_key: KEY, config_value: { theme } })
      .orUpdate(['config_value'], ['config_key']).updateEntity(false).execute();
    return { theme };
  }
}
