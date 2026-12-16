import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import {
  createTestVideo,
  generateSampleVideo,
  videoTestImports,
} from '../test/video-fixtures';
import { Video } from './entities/video.entity';
import {
  InvalidMediaError,
  MediaInspectorService,
} from './media-inspector.service';
import { VideoProcessingService } from './video-processing.service';
import { VideoFailureReason, VideoStatus } from './videos.types';

describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let dataSource: DataSource;
  let sample: Buffer;

  beforeAll(async () => {
    sample = generateSampleVideo();
    module = await Test.createTestingModule({
      imports: [
        ...videoTestImports(),
        TypeOrmModule.forFeature([Video]),
        StorageModule,
      ],
      providers: [VideoProcessingService, MediaInspectorService],
    }).compile();
    Logger.overrideLogger(false);
    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
  }, 30000);

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function createStoredVideo(content: Buffer, status: VideoStatus) {
    const video = await createTestVideo(dataSource, { status });
    await storage.putObject(video.storage_key, content, 'video/mp4');
    return video;
  }

  const reload = ({ id }: Video) =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  it('should fill the data, store the thumbnail and move to ready', async () => {
    const video = await createStoredVideo(sample, VideoStatus.PROCESSING);

    await service.process(video.id);

    const processed = await reload(video);
    expect(processed.status).toBe(VideoStatus.READY);
    expect(processed.duration_seconds).toBeCloseTo(2, 0);
    expect(processed.metadata).toMatchObject({ width: 320, height: 240 });
    expect(processed.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
    expect(
      await storage.getObjectSize(processed.thumbnail_key!),
    ).toBeGreaterThan(1000);
  });

  it('should give the same result when the job is delivered twice', async () => {
    const video = await createStoredVideo(sample, VideoStatus.PROCESSING);

    await Promise.all([service.process(video.id), service.process(video.id)]);
    const first = await reload(video);
    await service.process(video.id);

    expect(first.status).toBe(VideoStatus.READY);
    expect(await reload(video)).toEqual(first);
  });

  it('should ignore a video that is still a draft', async () => {
    const video = await createStoredVideo(sample, VideoStatus.DRAFT);

    await service.process(video.id);

    expect((await reload(video)).status).toBe(VideoStatus.DRAFT);
  });

  it('should refuse a file that is not a video', async () => {
    const video = await createStoredVideo(
      Buffer.from('not a video'.repeat(100)),
      VideoStatus.PROCESSING,
    );

    await expect(service.process(video.id)).rejects.toThrow(InvalidMediaError);
    expect((await reload(video)).status).toBe(VideoStatus.PROCESSING);
  });

  it('should not turn a ready video into error', async () => {
    const ready = await createTestVideo(dataSource, {
      status: VideoStatus.READY,
    });
    const processing = await createTestVideo(dataSource, {
      status: VideoStatus.PROCESSING,
    });

    for (const { id } of [ready, processing]) {
      await service.markAsFailed(id, VideoFailureReason.PROCESSING_FAILED);
    }

    expect((await reload(ready)).status).toBe(VideoStatus.READY);
    expect(await reload(processing)).toMatchObject({
      status: VideoStatus.ERROR,
      failure_reason: VideoFailureReason.PROCESSING_FAILED,
    });
  });
});
