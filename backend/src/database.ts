import { DataSourceOptions } from 'typeorm';
import { PushDevice, PushDeviceChallenge } from './modules/push-workflow/push-device.entity';
import { PushDelivery } from './modules/push-workflow/push-delivery.entity';
import { PushChannel, PushChannelLog } from './modules/push-channels/push-channel.entity';
import { NotificationDraft } from './modules/notification-drafts/notification-draft.entity';
import { IdentitySession } from './modules/auth/identity-session.entity';
import { User } from './modules/users/entities/user.entity';
import { Session } from './modules/sessions/entities/session.entity';
import { RoadshowRegistration } from './modules/roadshow/entities/roadshow-registration.entity';
import { RegistrationMember } from './modules/roadshow/entities/registration-member.entity';
import { Submission } from './modules/submissions/entities/submission.entity';
import { LineupChoice } from './modules/submissions/entities/lineup-choice.entity';
import { SubmissionSong } from './modules/submissions/entities/submission-song.entity';
import { Song, SharedTerm } from './modules/songs/entities/song.entity';
import { ClientEvent } from './modules/client-events/entities/client-event.entity';
import { ClientConfig } from './modules/client-config/entities/client-config.entity';
import { SystemLog } from './modules/system-logs/entities/system-log.entity';
import { RoadshowPosition } from './modules/roadshow/entities/roadshow-position.entity';
import { RoadshowPositionEvent } from './modules/roadshow/entities/roadshow-position-event.entity';
import { ObjectStorageConfig } from './modules/upload/entities/object-storage-config.entity';

export function databaseOptions(): DataSourceOptions {
  const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD, DB_DATABASE } = process.env;
  if (!DB_USERNAME || !DB_PASSWORD || !DB_DATABASE) throw new Error('数据库配置不完整');
  return {
    type: 'mysql', host: DB_HOST || '127.0.0.1', port: Number(DB_PORT || 3306),
    username: DB_USERNAME, password: DB_PASSWORD, database: DB_DATABASE,
    charset: 'utf8mb4', synchronize: false,
    entities: [
      User, IdentitySession, Session, RoadshowRegistration, RegistrationMember,
      Submission, SubmissionSong, LineupChoice, Song, SharedTerm, ClientEvent, ClientConfig, SystemLog,
      RoadshowPosition, RoadshowPositionEvent, ObjectStorageConfig, NotificationDraft, PushChannel, PushChannelLog, PushDevice, PushDeviceChallenge, PushDelivery,
    ],
  };
}
