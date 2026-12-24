import {Module} from '@nestjs/common';
import {ConfigService} from '@nestjs/config';
import {TypeOrmModule} from '@nestjs/typeorm';
import {PushChannelModule} from '../push-channels/push-channel.module';
import {PushDevice,PushDeviceChallenge} from './push-device.entity';
import {PushDelivery} from './push-delivery.entity';
import {PushDeviceController} from './push-device.controller';
import {PushDeviceService} from './push-device.service';
import {PushDeliveryController} from './push-delivery.controller';
import {PushDeliveryService} from './push-delivery.service';
import {PushFlowCrypto} from './push-flow-crypto.service';
import {PUSH_FLOW_TRANSPORT,PushFlowRuntime} from './push-flow-runtime.service';
import {LivePushTransport} from '../push-adapters/live-push.transport';
@Module({imports:[TypeOrmModule.forFeature([PushDevice,PushDeviceChallenge,PushDelivery]),PushChannelModule],controllers:[PushDeviceController,PushDeliveryController],providers:[PushDeviceService,PushDeliveryService,PushFlowCrypto,PushFlowRuntime,{provide:PUSH_FLOW_TRANSPORT,inject:[ConfigService],useFactory:(config:ConfigService)=>new LivePushTransport({enabled:config.get<string>('PUSH_LIVE_ENABLED')==='true'})}]})
export class PushWorkflowModule{}
