import { PushWorkflowModule } from './modules/push-workflow/push-workflow.module';
import { PushChannelModule } from './modules/push-channels/push-channel.module';
import { NotificationDraftModule } from './modules/notification-drafts/notification-draft.module';
import { Module } from '@nestjs/common';
import { databaseOptions } from './database';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { join } from 'path';
import { AuthModule } from './modules/auth/auth.module';
import { UserModule } from './modules/users/user.module';
import { SessionModule } from './modules/sessions/session.module';
import { RoadshowModule } from './modules/roadshow/roadshow.module';
import { SubmissionModule } from './modules/submissions/submission.module';
import { SongModule } from './modules/songs/song.module';
import { UploadModule } from './modules/upload/upload.module';
import { AdminModule } from './modules/admin/admin.module';
import { ClientEventsModule } from './modules/client-events/client-events.module';
import { ClientConfigModule } from './modules/client-config/client-config.module';
import { SystemLogsModule } from './modules/system-logs/system-logs.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: join(__dirname, '..', '.env') }),
    TypeOrmModule.forRootAsync({ imports: [ConfigModule], useFactory: databaseOptions }),
    AuthModule, UserModule, SessionModule, RoadshowModule, SubmissionModule,
    SongModule, UploadModule, AdminModule, ClientEventsModule, ClientConfigModule,
    SystemLogsModule, NotificationDraftModule, PushChannelModule, PushWorkflowModule,
  ],
})
export class AppModule {}
