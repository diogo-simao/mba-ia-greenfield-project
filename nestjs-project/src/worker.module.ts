import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import databaseConfig from './config/database.config';
import { envValidationSchema } from './config/env.validation';
import queueConfig from './config/queue.config';
import storageConfig from './config/storage.config';
import { DatabaseModule } from './database/database.module';
import { UsersModule } from './users/users.module';
import { VideosWorkerModule } from './videos/videos-worker.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, queueConfig, storageConfig],
      validationSchema: envValidationSchema,
      validationOptions: { allowUnknown: true, abortEarly: false },
    }),
    DatabaseModule,
    // Registers the User and Channel entities, which Video relates to.
    UsersModule,
    VideosWorkerModule,
  ],
})
export class WorkerModule {}
