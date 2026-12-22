import { Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import queueConfig from '../config/queue.config';

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [queueConfig.KEY],
      useFactory: (cfg: ConfigType<typeof queueConfig>) => ({
        prefix: cfg.prefix,
        connection: { host: cfg.host, port: cfg.port },
      }),
    }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
