import {Body,Controller,Get,Header,Param,Post,UseGuards} from '@nestjs/common';
import {AuthGuard} from '@nestjs/passport';
import {RolesGuard} from '../../common/guards/roles.guard';
import {Roles} from '../../common/decorators/roles.decorator';
import {CurrentUser} from '../../common/decorators/current-user.decorator';
import {UserRole} from '../users/entities/user.entity';
import {DeliveryActor,PushDeliveryService} from './push-delivery.service';
@Controller('admin/push-deliveries')
@UseGuards(AuthGuard('jwt'),RolesGuard)
@Roles(UserRole.ADMIN,UserRole.ORGANIZER)
export class PushDeliveryController{
 constructor(private readonly service:PushDeliveryService){}
 @Get('capabilities') @Header('Cache-Control','no-store')capabilities(@CurrentUser()a:DeliveryActor){return this.service.capabilities(a);}
 @Get('recipients') @Header('Cache-Control','no-store')recipients(@CurrentUser()a:DeliveryActor){return this.service.recipients(a);}
 @Get() @Header('Cache-Control','no-store')list(@CurrentUser()a:DeliveryActor){return this.service.list(a);}
 @Get(':id') @Header('Cache-Control','no-store')get(@Param('id')id:string,@CurrentUser()a:DeliveryActor){return this.service.get(id,a);}
 @Post() @Header('Cache-Control','no-store')create(@Body()body:unknown,@CurrentUser()a:DeliveryActor){return this.service.create(body,a);}
 @Post(':id/approve') @Header('Cache-Control','no-store')approve(@Param('id')id:string,@Body()body:unknown,@CurrentUser()a:DeliveryActor){return this.service.approve(id,body,a);}
 @Post(':id/execute') @Header('Cache-Control','no-store')execute(@Param('id')id:string,@Body()body:unknown,@CurrentUser()a:DeliveryActor){return this.service.execute(id,body,a);}
 @Post(':id/cancel') @Header('Cache-Control','no-store')cancel(@Param('id')id:string,@Body()body:unknown,@CurrentUser()a:DeliveryActor){return this.service.cancel(id,body,a);}
}
