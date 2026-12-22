import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StorageService } from '../storage/storage.service';
import { Video } from './entities/video.entity';
import { MediaInspectorService } from './media-inspector.service';
import {
  PROCESSING_URL_EXPIRATION_SECONDS,
  THUMBNAIL_CONTENT_TYPE,
} from './videos.constants';
import { VideoFailureReason, VideoStatus } from './videos.types';

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly mediaInspector: MediaInspectorService,
  ) {}

  /** The queue may deliver the same job twice: running again is harmless. */
  async process(videoId: string): Promise<void> {
    const video = await this.videoRepository.findOneBy({
      id: videoId,
      status: VideoStatus.PROCESSING,
    });
    if (!video) {
      this.logger.warn(`Video ${videoId} is not waiting for processing`);
      return;
    }

    const url = await this.storageService.signInternalGet(video.storage_key, {
      expiresIn: PROCESSING_URL_EXPIRATION_SECONDS,
    });
    const info = await this.mediaInspector.probe(url);
    const thumbnail = await this.mediaInspector.extractThumbnail(url, info);

    const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
    await this.storageService.putObject(
      thumbnailKey,
      thumbnail,
      THUMBNAIL_CONTENT_TYPE,
    );

    await this.videoRepository.update(
      { id: video.id, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: info.durationSeconds,
        metadata: info.metadata,
        thumbnail_key: thumbnailKey,
      },
    );
    this.logger.log(`Video ${videoId} is ready`);
  }

  async markAsFailed(
    videoId: string,
    reason: VideoFailureReason,
  ): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      { status: VideoStatus.ERROR, failure_reason: reason },
    );
  }
}
