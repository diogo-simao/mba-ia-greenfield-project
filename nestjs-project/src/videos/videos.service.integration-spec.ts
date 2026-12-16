import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { cleanAllTables } from '../test/create-test-data-source';
import {
  createTestChannel,
  putToSignedUrl,
  videoTestImports,
} from '../test/video-fixtures';
import { Video } from './entities/video.entity';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';
import { VideoStatus } from './videos.types';

const CONTENT = Buffer.from([1, 2, 3, 4, 5]);

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let dataSource: DataSource;
  let queue: Queue;
  let channel: Channel;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [...videoTestImports(), VideosModule],
    }).compile();
    service = module.get(VideosService);
    dataSource = module.get(DataSource);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    channel = await createTestChannel(dataSource);
  });

  const start = () =>
    service.startUpload(channel.user_id, {
      file_name: 'clip.mp4',
      file_size: CONTENT.length,
      content_type: 'video/mp4',
    });

  const sendPart = async (slug: string) => {
    const { parts } = await service.createPartUrls(channel.user_id, slug, [1]);
    return putToSignedUrl(parts[0].url, CONTENT);
  };

  const findVideo = (slug: string) =>
    dataSource.getRepository(Video).findOneByOrFail({ slug });

  it('should register the draft in the channel of the user', async () => {
    const { id, slug } = await start();

    const video = await findVideo(slug);
    expect(video).toMatchObject({
      id,
      channel_id: channel.id,
      title: 'clip',
      status: VideoStatus.DRAFT,
      original_file_name: 'clip.mp4',
      size_bytes: CONTENT.length,
      storage_key: `videos/${id}/original`,
    });
    expect(video.upload_id).toBeTruthy();
  });

  it('should show a part as uploaded after it is sent', async () => {
    const { slug } = await start();
    const before = await service.getUpload(channel.user_id, slug);

    const response = await sendPart(slug);

    const after = await service.getUpload(channel.user_id, slug);
    expect(response.status).toBe(200);
    expect(before.uploaded_parts).toEqual([]);
    expect(after.uploaded_parts).toEqual([1]);
  });

  it('should move to processing with a single job, even when called twice', async () => {
    const { id, slug } = await start();
    await sendPart(slug);

    await service.completeUpload(channel.user_id, slug);
    await service.completeUpload(channel.user_id, slug);

    const video = await findVideo(slug);
    expect(video.status).toBe(VideoStatus.PROCESSING);
    expect(video.upload_id).toBeNull();
    const jobs = await queue.getJobs(['waiting']);
    expect(jobs.map(({ data }) => data as unknown)).toEqual([{ videoId: id }]);
  });

  it('should recover when the database update did not happen', async () => {
    const { id, slug } = await start();
    await sendPart(slug);
    const { upload_id } = await findVideo(slug);
    await service.completeUpload(channel.user_id, slug);
    await dataSource
      .getRepository(Video)
      .update({ id }, { status: VideoStatus.DRAFT, upload_id });

    await service.completeUpload(channel.user_id, slug);

    expect((await findVideo(slug)).status).toBe(VideoStatus.PROCESSING);
  });

  it('should not show the video to another user', async () => {
    const { slug } = await start();
    const other = await createTestChannel(dataSource);

    await expect(service.getStatus(other.user_id, slug)).rejects.toThrow(
      VideoNotFoundException,
    );
  });

  it('should only find by the link a video that is ready', async () => {
    const { id, slug } = await start();
    await expect(service.getPublicVideo(slug)).rejects.toThrow(
      VideoNotFoundException,
    );

    await dataSource
      .getRepository(Video)
      .update({ id }, { status: VideoStatus.READY });

    expect(await service.getPublicVideo(slug)).toMatchObject({
      slug,
      channel: { name: channel.name, nickname: channel.nickname },
    });
  });
});
