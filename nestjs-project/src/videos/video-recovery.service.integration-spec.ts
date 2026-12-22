import { Logger } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { cleanAllTables } from '../test/create-test-data-source';
import { createTestVideo, videoTestImports } from '../test/video-fixtures';
import { Video } from './entities/video.entity';
import { VideoQueueModule } from './video-queue.module';
import { VideoRecoveryService } from './video-recovery.service';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import { VideoStatus } from './videos.types';

describe('VideoRecoveryService (integration)', () => {
  let module: TestingModule;
  let queue: Queue;
  let dataSource: DataSource;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ...videoTestImports(),
        TypeOrmModule.forFeature([Video]),
        VideoQueueModule,
      ],
      providers: [VideoRecoveryService],
    }).compile();
    Logger.overrideLogger(false);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    dataSource = module.get(DataSource);
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('should enqueue only the videos left in processing', async () => {
    const [stuck] = await Promise.all(
      [VideoStatus.PROCESSING, VideoStatus.DRAFT, VideoStatus.READY].map(
        (status) => createTestVideo(dataSource, { status }),
      ),
    );

    await module.get(VideoRecoveryService).onApplicationBootstrap();

    const jobs = await queue.getJobs(['waiting']);
    expect(jobs.map(({ id }) => id)).toEqual([stuck.id]);
  });
});
