import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ProcessingQueueUnavailableException } from '../common/exceptions/domain.exception';
import {
  ENQUEUE_TIMEOUT_MS,
  PROCESSING_ATTEMPTS,
  PROCESSING_BACKOFF_MS,
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
} from './videos.constants';
import type { ProcessVideoJob } from './videos.types';

@Injectable()
export class VideoProcessingProducer {
  private readonly logger = new Logger(VideoProcessingProducer.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoJob>,
  ) {}

  /** Repeating the call for the same video keeps a single job in the queue. */
  async enqueue(videoId: string): Promise<void> {
    const publication = this.queue.add(
      PROCESS_VIDEO_JOB,
      { videoId },
      {
        jobId: videoId,
        attempts: PROCESSING_ATTEMPTS,
        backoff: { type: 'exponential', delay: PROCESSING_BACKOFF_MS },
        // The result is in the database; removing frees the job id.
        removeOnComplete: true,
        removeOnFail: true,
      },
    );

    let timer: NodeJS.Timeout | undefined;
    // Without Redis, BullMQ waits for the connection instead of failing.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Timed out waiting for Redis')),
        ENQUEUE_TIMEOUT_MS,
      );
    });

    try {
      await Promise.race([publication, timeout]);
    } catch (error) {
      publication.catch(() => undefined);
      this.logger.error(`Could not enqueue video ${videoId}`, error);
      throw new ProcessingQueueUnavailableException();
    } finally {
      clearTimeout(timer);
    }
  }
}
