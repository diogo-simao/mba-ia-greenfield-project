import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Job, UnrecoverableError } from 'bullmq';
import { InvalidMediaError } from './media-inspector.service';
import { VideoProcessingProcessor } from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';
import type { ProcessVideoJob } from './videos.types';
import { VideoFailureReason } from './videos.types';

const makeJob = (overrides: Partial<Job> = {}) =>
  ({
    data: { videoId: 'video-id' },
    attemptsMade: 1,
    ...overrides,
  }) as Job<ProcessVideoJob>;

describe('VideoProcessingProcessor', () => {
  const processingService = { process: jest.fn(), markAsFailed: jest.fn() };
  let processor: VideoProcessingProcessor;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProcessor,
        { provide: VideoProcessingService, useValue: processingService },
      ],
    }).compile();
    Logger.overrideLogger(false);
    processor = module.get(VideoProcessingProcessor);
  });

  describe('process', () => {
    it('should mark an invalid file and stop the retries', async () => {
      processingService.process.mockRejectedValue(new InvalidMediaError('bad'));

      await expect(processor.process(makeJob())).rejects.toThrow(
        UnrecoverableError,
      );
      expect(processingService.markAsFailed).toHaveBeenCalledWith(
        'video-id',
        VideoFailureReason.INVALID_MEDIA,
      );
    });

    it('should let the queue retry any other failure', async () => {
      const failure = new Error('Storage is down');
      processingService.process.mockRejectedValue(failure);

      await expect(processor.process(makeJob())).rejects.toBe(failure);
      expect(processingService.markAsFailed).not.toHaveBeenCalled();
    });
  });

  describe('onFailed', () => {
    it('should keep the status while there are retries left', async () => {
      await processor.onFailed(makeJob(), new Error('Storage is down'));

      expect(processingService.markAsFailed).not.toHaveBeenCalled();
    });

    it('should mark the video after the last attempt', async () => {
      await processor.onFailed(
        makeJob({ attemptsMade: 3, finishedOn: Date.now() }),
        new Error('Storage is down'),
      );

      expect(processingService.markAsFailed).toHaveBeenCalledWith(
        'video-id',
        VideoFailureReason.PROCESSING_FAILED,
      );
    });

    it('should not reject when the database is unavailable', async () => {
      processingService.markAsFailed.mockRejectedValue(
        new Error('No database'),
      );

      await expect(
        processor.onFailed(makeJob({ finishedOn: 1 }), new Error('x')),
      ).resolves.toBeUndefined();
    });
  });
});
