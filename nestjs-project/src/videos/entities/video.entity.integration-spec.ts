import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { createTestVideo } from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { VideoStatus } from '../videos.types';
import { Video } from './video.entity';

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let repository: Repository<Video>;

  beforeAll(async () => {
    dataSource = createTestDataSource([User, Channel, Video]);
    await dataSource.initialize();
    repository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  it('should start as draft, without the data filled by the worker', async () => {
    const video = await createTestVideo(dataSource);

    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.duration_seconds).toBeNull();
    expect(video.metadata).toBeNull();
    expect(video.thumbnail_key).toBeNull();
    expect(video.failure_reason).toBeNull();
    expect(video.created_at).toBeInstanceOf(Date);
  });

  it('should reject a repeated slug', async () => {
    const { slug } = await createTestVideo(dataSource);

    await expect(createTestVideo(dataSource, { slug })).rejects.toThrow(
      QueryFailedError,
    );
  });

  it('should reject a video of a channel that does not exist', async () => {
    await expect(
      createTestVideo(dataSource, {
        channel_id: '00000000-0000-4000-8000-000000000000',
      }),
    ).rejects.toThrow(/foreign key/);
  });

  it('should reject a status outside the lifecycle', async () => {
    await expect(
      createTestVideo(dataSource, { status: 'unknown' as VideoStatus }),
    ).rejects.toThrow(/enum/);
  });

  it('should read a 10 GiB size as a number', async () => {
    const video = await createTestVideo(dataSource, {
      size_bytes: 10 * 1024 ** 3,
    });

    expect(video.size_bytes).toBe(10_737_418_240);
  });

  it('should be reachable from its channel and removed with it', async () => {
    const { id } = await createTestVideo(dataSource);
    const video = await repository.findOneOrFail({
      where: { id },
      relations: { channel: true },
    });

    await dataSource.getRepository(Channel).delete(video.channel.id);

    expect(await repository.countBy({ id })).toBe(0);
  });
});
