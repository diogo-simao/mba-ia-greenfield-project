import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { InvalidMediaError } from './media-inspector.service';
import { VideoProcessingService } from './video-processing.service';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import type { ProcessVideoJob } from './videos.types';
import { VideoFailureReason } from './videos.types';

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(private readonly processingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJob>): Promise<void> {
    const { videoId } = job.data;
    try {
      await this.processingService.process(videoId);
    } catch (error) {
      if (!(error instanceof InvalidMediaError)) throw error;
      await this.processingService.markAsFailed(
        videoId,
        VideoFailureReason.INVALID_MEDIA,
      );
      throw new UnrecoverableError(error.message);
    }
  }

  /** Also covers a job that failed because its worker died repeatedly. */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJob> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { videoId } = job.data;
    this.logger.error(
      `Attempt ${job.attemptsMade} failed for video ${videoId}: ${error.message}`,
    );

    // `finishedOn` is only set when there is no retry left.
    if (!job.finishedOn) return;
    try {
      await this.processingService.markAsFailed(
        videoId,
        VideoFailureReason.PROCESSING_FAILED,
      );
    } catch (updateError) {
      // Nobody awaits an event listener. The video stays in `processing` and
      // returns to the queue when the worker starts again.
      this.logger.error(`Could not update video ${videoId}`, updateError);
    }
  }
}
