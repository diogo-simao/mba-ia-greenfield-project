import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ProcessingQueueUnavailableException } from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import { VideoProcessingProducer } from './video-processing.producer';
import { VideoQueueModule } from './video-queue.module';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import type { ProcessVideoJob } from './videos.types';

describe('VideoProcessingProducer (integration)', () => {
  let module: TestingModule;
  let queue: Queue;
  let producer: VideoProcessingProducer;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        VideoQueueModule,
      ],
    }).compile();
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    producer = module.get(VideoProcessingProducer);
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('should publish one job per video, with retry', async () => {
    await producer.enqueue('video-1');
    await producer.enqueue('video-1');

    const jobs = await queue.getJobs(['waiting']);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].data).toEqual({ videoId: 'video-1' });
    expect(jobs[0].opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    });
  });

  it('should fail instead of waiting forever when Redis does not answer', async () => {
    const connection = new Redis({
      host: 'redis',
      port: 1,
      maxRetriesPerRequest: null,
    });
    connection.on('error', () => undefined);
    const offlineQueue = new Queue<ProcessVideoJob>('offline', {
      connection,
    });
    offlineQueue.on('error', () => undefined);

    await expect(
      new VideoProcessingProducer(offlineQueue).enqueue('video-1'),
    ).rejects.toThrow(ProcessingQueueUnavailableException);

    connection.disconnect();
  }, 15000);
});
