import { getRepositoryToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import { QueryFailedError } from 'typeorm';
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
import { UploadNotFoundError } from '../storage/storage.types';
import { Video } from './entities/video.entity';
import { VideoProcessingProducer } from './video-processing.producer';
import { MAX_SLUG_ATTEMPTS, UPLOAD_PART_SIZE_BYTES } from './videos.constants';
import { VideosService } from './videos.service';
import { VideoStatus } from './videos.types';

const LAST_PART_SIZE = 100;

function makeVideo(overrides: Partial<Video> = {}): Video {
  return Object.assign(new Video(), {
    id: 'video-id',
    slug: 'abcdefghijk',
    title: 'Title',
    status: VideoStatus.DRAFT,
    size_bytes: UPLOAD_PART_SIZE_BYTES + LAST_PART_SIZE,
    storage_key: 'videos/video-id/original',
    upload_id: 'upload-id',
    ...overrides,
  });
}

function makeUniqueViolation(): QueryFailedError {
  return new QueryFailedError(
    'INSERT',
    [],
    Object.assign(new Error('duplicate key'), { code: '23505' }),
  );
}

const ALL_PARTS = [
  { partNumber: 1, size: UPLOAD_PART_SIZE_BYTES, etag: 'a' },
  { partNumber: 2, size: LAST_PART_SIZE, etag: 'b' },
];

describe('VideosService', () => {
  const repository = {
    create: jest.fn((data: Partial<Video>) => Object.assign(new Video(), data)),
    insert: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const channelsService = { findByUserId: jest.fn() };
  const storageService = {
    createMultipartUpload: jest.fn(),
    signUploadPart: jest.fn(),
    listParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    getObjectSize: jest.fn(),
  };
  const producer = { enqueue: jest.fn() };
  let service: VideosService;

  beforeEach(async () => {
    jest.resetAllMocks();
    repository.create.mockImplementation((data) =>
      Object.assign(new Video(), data),
    );
    channelsService.findByUserId.mockResolvedValue({ id: 'channel-id' });
    storageService.createMultipartUpload.mockResolvedValue('upload-id');

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storageService },
        { provide: VideoProcessingProducer, useValue: producer },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('startUpload', () => {
    const dto = {
      file_name: 'my.trip.mp4',
      file_size: 10 * 1024 ** 3,
      content_type: 'video/mp4',
    };

    it('should split 10 GiB into 160 parts', async () => {
      const result = await service.startUpload('user-id', dto);

      expect(result.part_count).toBe(160);
    });

    it('should use the file name without extension when there is no title', async () => {
      const result = await service.startUpload('user-id', dto);

      expect(result.title).toBe('my.trip');
    });

    it('should keep the given title', async () => {
      const result = await service.startUpload('user-id', {
        ...dto,
        title: 'Trip',
      });

      expect(result.title).toBe('Trip');
    });

    it('should try another slug when the first one is taken', async () => {
      const slugs: string[] = [];
      repository.insert.mockImplementation((video: Video) => {
        slugs.push(video.slug);
        return slugs.length === 1
          ? Promise.reject(makeUniqueViolation())
          : Promise.resolve();
      });

      const result = await service.startUpload('user-id', dto);

      expect(slugs).toHaveLength(2);
      expect(slugs[0]).not.toBe(slugs[1]);
      expect(result.slug).toBe(slugs[1]);
    });

    it('should give up after the maximum number of slugs', async () => {
      repository.insert.mockRejectedValue(makeUniqueViolation());

      await expect(service.startUpload('user-id', dto)).rejects.toThrow(
        QueryFailedError,
      );
      expect(repository.insert).toHaveBeenCalledTimes(MAX_SLUG_ATTEMPTS);
    });

    it('should not retry other database errors', async () => {
      repository.insert.mockRejectedValue(new Error('Connection lost'));

      await expect(service.startUpload('user-id', dto)).rejects.toThrow(
        'Connection lost',
      );
      expect(repository.insert).toHaveBeenCalledTimes(1);
    });

    it('should not open an upload for a user without channel', async () => {
      channelsService.findByUserId.mockResolvedValue(null);

      await expect(service.startUpload('user-id', dto)).rejects.toThrow(
        ChannelNotFoundException,
      );
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    });
  });

  describe('createPartUrls', () => {
    it('should sign the last part with only the remaining bytes', async () => {
      repository.findOne.mockResolvedValue(makeVideo());
      storageService.signUploadPart.mockResolvedValue('url');

      const { parts } = await service.createPartUrls('user-id', 'slug', [1, 2]);

      expect(parts.map(({ size }) => size)).toEqual([
        UPLOAD_PART_SIZE_BYTES,
        LAST_PART_SIZE,
      ]);
    });

    it('should reject a part after the last one', async () => {
      repository.findOne.mockResolvedValue(makeVideo());

      await expect(
        service.createPartUrls('user-id', 'slug', [1, 3]),
      ).rejects.toThrow(InvalidPartNumberException);
    });

    it('should reject a video that is no longer a draft', async () => {
      repository.findOne.mockResolvedValue(
        makeVideo({ status: VideoStatus.READY }),
      );

      await expect(
        service.createPartUrls('user-id', 'slug', [1]),
      ).rejects.toThrow(VideoUploadAlreadyCompletedException);
    });

    it('should reject a video that is not found for the user', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(
        service.createPartUrls('user-id', 'slug', [1]),
      ).rejects.toThrow(VideoNotFoundException);
    });
  });

  describe('getUpload', () => {
    it('should leave out a part with the wrong size', async () => {
      repository.findOne.mockResolvedValue(makeVideo());
      storageService.listParts.mockResolvedValue([
        ALL_PARTS[0],
        { ...ALL_PARTS[1], size: 1 },
      ]);

      const { uploaded_parts } = await service.getUpload('user-id', 'slug');

      expect(uploaded_parts).toEqual([1]);
    });

    it('should report an upload that storage has removed', async () => {
      repository.findOne.mockResolvedValue(makeVideo());
      storageService.listParts.mockRejectedValue(new UploadNotFoundError());

      await expect(service.getUpload('user-id', 'slug')).rejects.toThrow(
        VideoUploadExpiredException,
      );
    });
  });

  describe('completeUpload', () => {
    it('should change the status before enqueueing', async () => {
      repository.findOne.mockResolvedValue(makeVideo());
      storageService.listParts.mockResolvedValue(ALL_PARTS);

      const result = await service.completeUpload('user-id', 'slug');

      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(repository.update.mock.invocationCallOrder[0]).toBeLessThan(
        producer.enqueue.mock.invocationCallOrder[0],
      );
    });

    it('should keep the draft when parts are missing', async () => {
      repository.findOne.mockResolvedValue(makeVideo());
      storageService.listParts.mockResolvedValue([ALL_PARTS[0]]);

      await expect(service.completeUpload('user-id', 'slug')).rejects.toThrow(
        VideoUploadIncompleteException,
      );
      expect(repository.update).not.toHaveBeenCalled();
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('should continue when a previous call stopped after completing in storage', async () => {
      const video = makeVideo();
      repository.findOne.mockResolvedValue(video);
      storageService.listParts.mockRejectedValue(new UploadNotFoundError());
      storageService.getObjectSize.mockResolvedValue(video.size_bytes);

      await service.completeUpload('user-id', 'slug');

      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it('should report an expired upload', async () => {
      repository.findOne.mockResolvedValue(makeVideo());
      storageService.listParts.mockRejectedValue(new UploadNotFoundError());
      storageService.getObjectSize.mockResolvedValue(null);

      await expect(service.completeUpload('user-id', 'slug')).rejects.toThrow(
        VideoUploadExpiredException,
      );
    });

    it('should only enqueue again when the video is already in processing', async () => {
      repository.findOne.mockResolvedValue(
        makeVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await service.completeUpload('user-id', 'slug');

      expect(storageService.listParts).not.toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it.each([VideoStatus.READY, VideoStatus.ERROR])(
      'should refuse a video in %s',
      async (status) => {
        repository.findOne.mockResolvedValue(makeVideo({ status }));

        await expect(service.completeUpload('user-id', 'slug')).rejects.toThrow(
          VideoUploadAlreadyCompletedException,
        );
        expect(producer.enqueue).not.toHaveBeenCalled();
      },
    );
  });
});
