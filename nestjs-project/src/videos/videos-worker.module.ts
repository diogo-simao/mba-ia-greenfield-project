import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StorageModule } from '../storage/storage.module';
import { Video } from './entities/video.entity';
import { MediaInspectorService } from './media-inspector.service';
import { VideoProcessingProcessor } from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';
import { VideoQueueModule } from './video-queue.module';
import { VideoRecoveryService } from './video-recovery.service';

/** Consumer side of the videos. Loaded only by the worker process. */
@Module({
  imports: [TypeOrmModule.forFeature([Video]), StorageModule, VideoQueueModule],
  providers: [
    MediaInspectorService,
    VideoProcessingService,
    VideoProcessingProcessor,
    VideoRecoveryService,
  ],
})
export class VideosWorkerModule {}
