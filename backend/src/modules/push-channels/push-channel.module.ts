import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PushChannel, PushChannelLog } from './push-channel.entity';
import { PushChannelController } from './push-channel.controller';
import { PushChannelService } from './push-channel.service';
import { PushSecretService } from './push-secret.service';
@Module({imports:[TypeOrmModule.forFeature([PushChannel,PushChannelLog])],controllers:[PushChannelController],providers:[PushChannelService,PushSecretService],exports:[PushSecretService]})
export class PushChannelModule {}
