import { randomUUID } from 'crypto';
import { parse } from 'path';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  VideoNotFoundException,
  VideoUploadAlreadyCompletedException,
  VideoUploadExpiredException,
  VideoUploadIncompleteException,
} from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import type { StoredPart } from '../storage/storage.types';
import { UploadNotFoundError } from '../storage/storage.types';
import { buildAttachmentDisposition } from './content-disposition.util';
import { CreateVideoDto } from './dto/create-video.dto';
import { VideoDto, VideoStatusDto } from './dto/video-response.dto';
import {
  CompletedUploadDto,
  PartUrlsDto,
  StartedUploadDto,
  UploadProgressDto,
} from './dto/video-upload-response.dto';
import { Video } from './entities/video.entity';
import { generateSlug } from './slug.util';
import { VideoProcessingProducer } from './video-processing.producer';
import {
  MAX_SLUG_ATTEMPTS,
  PART_URL_EXPIRATION_SECONDS,
  PLAYBACK_URL_EXPIRATION_SECONDS,
  UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';
import { VideoStatus } from './videos.types';

const PG_UNIQUE_VIOLATION = '23505';

type DraftVideo = Video & { upload_id: string };

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string }).code === PG_UNIQUE_VIOLATION
  );
}

function partCountOf(video: Video): number {
  return Math.ceil(video.size_bytes / UPLOAD_PART_SIZE_BYTES);
}

function partSizeOf(video: Video, partNumber: number): number {
  const offset = (partNumber - 1) * UPLOAD_PART_SIZE_BYTES;
  return Math.min(UPLOAD_PART_SIZE_BYTES, video.size_bytes - offset);
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly producer: VideoProcessingProducer,
  ) {}

  async startUpload(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<StartedUploadDto> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new ChannelNotFoundException();

    const id = randomUUID();
    const storageKey = `videos/${id}/original`;
    const video = this.videoRepository.create({
      id,
      channel_id: channel.id,
      title: dto.title ?? parse(dto.file_name).name,
      status: VideoStatus.DRAFT,
      original_file_name: dto.file_name,
      content_type: dto.content_type,
      size_bytes: dto.file_size,
      storage_key: storageKey,
      upload_id: await this.storageService.createMultipartUpload(
        storageKey,
        dto.content_type,
      ),
    });
    await this.insertWithUniqueSlug(video);

    return {
      id,
      slug: video.slug,
      title: video.title,
      status: video.status,
      part_size: UPLOAD_PART_SIZE_BYTES,
      part_count: partCountOf(video),
    };
  }

  async getUpload(userId: string, slug: string): Promise<UploadProgressDto> {
    const video = await this.findOwnDraft(userId, slug);
    const parts = await this.listValidParts(video);

    return {
      part_size: UPLOAD_PART_SIZE_BYTES,
      part_count: partCountOf(video),
      uploaded_parts: parts.map(({ partNumber }) => partNumber),
    };
  }

  async createPartUrls(
    userId: string,
    slug: string,
    partNumbers: number[],
  ): Promise<PartUrlsDto> {
    const video = await this.findOwnDraft(userId, slug);
    const partCount = partCountOf(video);
    if (partNumbers.some((partNumber) => partNumber > partCount)) {
      throw new InvalidPartNumberException(partCount);
    }

    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => {
        const size = partSizeOf(video, partNumber);
        return {
          part_number: partNumber,
          size,
          url: await this.storageService.signUploadPart(
            video.storage_key,
            video.upload_id,
            partNumber,
            size,
            PART_URL_EXPIRATION_SECONDS,
          ),
        };
      }),
    );

    return { expires_in: PART_URL_EXPIRATION_SECONDS, parts };
  }

  /**
   * Storage, database and queue share no transaction, so every step can be
   * repeated: after a failure, the client calls this again.
   */
  async completeUpload(
    userId: string,
    slug: string,
  ): Promise<CompletedUploadDto> {
    const video = await this.findOwn(userId, slug);

    if (video.status === VideoStatus.DRAFT) {
      await this.finishMultipartUpload(video as DraftVideo);
      await this.videoRepository.update(
        { id: video.id, status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING, upload_id: null },
      );
    } else if (video.status !== VideoStatus.PROCESSING) {
      throw new VideoUploadAlreadyCompletedException();
    }

    await this.producer.enqueue(video.id);
    return { slug: video.slug, status: VideoStatus.PROCESSING };
  }

  async getStatus(userId: string, slug: string): Promise<VideoStatusDto> {
    const video = await this.findOwn(userId, slug);
    return {
      slug: video.slug,
      title: video.title,
      status: video.status,
      failure_reason: video.failure_reason,
      duration_seconds: video.duration_seconds,
      metadata: video.metadata,
    };
  }

  async getPublicVideo(slug: string): Promise<VideoDto> {
    const video = await this.findReady(slug);
    return {
      slug: video.slug,
      title: video.title,
      duration_seconds: video.duration_seconds,
      metadata: video.metadata,
      channel: {
        name: video.channel.name,
        nickname: video.channel.nickname,
      },
      created_at: video.created_at,
    };
  }

  async getStreamUrl(slug: string): Promise<string> {
    const video = await this.findReady(slug);
    return this.storageService.signPublicGet(video.storage_key, {
      expiresIn: PLAYBACK_URL_EXPIRATION_SECONDS,
    });
  }

  async getDownloadUrl(slug: string): Promise<string> {
    const video = await this.findReady(slug);
    return this.storageService.signPublicGet(video.storage_key, {
      expiresIn: PLAYBACK_URL_EXPIRATION_SECONDS,
      contentDisposition: buildAttachmentDisposition(video.original_file_name),
    });
  }

  async getThumbnailUrl(slug: string): Promise<string> {
    const video = await this.findReady(slug);
    if (!video.thumbnail_key) throw new VideoNotFoundException();
    return this.storageService.signPublicGet(video.thumbnail_key, {
      expiresIn: PLAYBACK_URL_EXPIRATION_SECONDS,
    });
  }

  private async insertWithUniqueSlug(video: Video): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      video.slug = generateSlug();
      try {
        await this.videoRepository.insert(video);
        return;
      } catch (error) {
        if (!isUniqueViolation(error) || attempt === MAX_SLUG_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  private async finishMultipartUpload(video: DraftVideo): Promise<void> {
    try {
      const parts = await this.storageService.listParts(
        video.storage_key,
        video.upload_id,
      );
      const validParts = this.filterValidParts(video, parts);
      const missing = partCountOf(video) - validParts.length;
      if (missing > 0) throw new VideoUploadIncompleteException(missing);

      await this.storageService.completeMultipartUpload(
        video.storage_key,
        video.upload_id,
        validParts,
      );
    } catch (error) {
      if (!(error instanceof UploadNotFoundError)) throw error;
      // Either a previous call completed it and stopped before the database
      // update, or the upload expired.
      const storedSize = await this.storageService.getObjectSize(
        video.storage_key,
      );
      if (storedSize !== video.size_bytes) {
        throw new VideoUploadExpiredException();
      }
    }
  }

  private async listValidParts(video: DraftVideo): Promise<StoredPart[]> {
    try {
      const parts = await this.storageService.listParts(
        video.storage_key,
        video.upload_id,
      );
      return this.filterValidParts(video, parts);
    } catch (error) {
      if (error instanceof UploadNotFoundError) {
        throw new VideoUploadExpiredException();
      }
      throw error;
    }
  }

  private filterValidParts(video: Video, parts: StoredPart[]): StoredPart[] {
    return parts.filter(
      ({ partNumber, size }) =>
        partNumber <= partCountOf(video) &&
        size === partSizeOf(video, partNumber),
    );
  }

  private async findOwn(userId: string, slug: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { slug, channel: { user_id: userId } },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  private async findOwnDraft(
    userId: string,
    slug: string,
  ): Promise<DraftVideo> {
    const video = await this.findOwn(userId, slug);
    if (video.status !== VideoStatus.DRAFT) {
      throw new VideoUploadAlreadyCompletedException();
    }
    return video as DraftVideo;
  }

  private async findReady(slug: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { slug, status: VideoStatus.READY },
      relations: { channel: true },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }
}
