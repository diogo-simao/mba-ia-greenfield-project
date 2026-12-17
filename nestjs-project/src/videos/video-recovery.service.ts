import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Video } from './entities/video.entity';
import { VideoProcessingProducer } from './video-processing.producer';
import { VideoStatus } from './videos.types';

/**
 * The `processing` status records the intent to process. When the worker
 * starts, videos whose job was lost (crash between the database and the queue,
 * or loss of the Redis data) return to the queue.
 */
@Injectable()
export class VideoRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(VideoRecoveryService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly producer: VideoProcessingProducer,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const videos = await this.videoRepository.find({
        select: { id: true },
        where: { status: VideoStatus.PROCESSING },
      });
      for (const { id } of videos) {
        await this.producer.enqueue(id);
      }
      this.logger.log(`Checked ${videos.length} video(s) in processing`);
    } catch (error) {
      // Must not stop the worker: new jobs can still be processed.
      this.logger.error('Could not check the videos in processing', error);
    }
  }
}
