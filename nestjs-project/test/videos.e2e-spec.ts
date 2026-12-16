import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createTestChannel,
  createTestVideo,
  generateSampleVideo,
  putToSignedUrl,
} from '../src/test/video-fixtures';
import {
  UPLOAD_PART_SIZE_BYTES,
  VIDEO_PROCESSING_QUEUE,
} from '../src/videos/videos.constants';
import { VideoStatus } from '../src/videos/videos.types';
import { WorkerModule } from '../src/worker.module';

const MAX_SIZE = 10 * 1024 ** 3;
const FINAL_STATUS = ['ready', 'error'];

describe('Videos (e2e)', () => {
  let app: INestApplication<App>;
  let worker: TestingModule;
  let dataSource: DataSource;
  let queue: Queue;
  let throttlerStorage: ThrottlerStorageService;
  let sample: Buffer;
  let token: string;
  let channelId: string;

  beforeAll(async () => {
    sample = generateSampleVideo();

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();

    dataSource = moduleFixture.get(DataSource);
    queue = moduleFixture.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    throttlerStorage =
      moduleFixture.get<ThrottlerStorageService>(ThrottlerStorage);
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);

    // The real worker, in its own application context, as in `src/worker.ts`.
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    Logger.overrideLogger(false);
    await worker.init();
  }, 60000);

  afterAll(async () => {
    await worker.close();
    await queue.obliterate({ force: true });
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
    ({ token, channelId } = await createUser());
  });

  async function createUser() {
    const channel = await createTestChannel(dataSource);
    return {
      channelId: channel.id,
      token: await app
        .get(JwtService)
        .signAsync({ sub: channel.user_id, email: 'user@example.com' }),
    };
  }

  const get = (path: string, auth?: string) => {
    const call = request(app.getHttpServer()).get(path);
    return auth ? call.set('Authorization', `Bearer ${auth}`) : call;
  };
  const post = (path: string, body: object = {}, auth: string = token) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${auth}`)
      .send(body);

  const start = async (body: object = {}) => {
    const response = await post('/videos', {
      file_name: 'férias.mp4',
      file_size: sample.length,
      content_type: 'video/mp4',
      ...body,
    }).expect(201);
    return response.body as { slug: string; part_count: number };
  };

  const sendPart = async (slug: string, content: Buffer) => {
    const response = await post(`/videos/${slug}/upload/part-urls`, {
      part_numbers: [1],
    }).expect(200);
    const [{ url }] = (response.body as { parts: { url: string }[] }).parts;
    return putToSignedUrl(url, content);
  };

  async function waitForFinalStatus(slug: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { body } = await get(`/videos/${slug}/status`, token).expect(200);
      const video = body as { status: string; failure_reason: string | null };
      if (FINAL_STATUS.includes(video.status)) return video;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('Video was not processed in time');
  }

  it('uploads, processes, streams and downloads a video', async () => {
    const { slug, part_count } = await start({ title: 'Férias' });
    expect(part_count).toBe(1);
    expect((await sendPart(slug, sample)).status).toBe(200);

    const completed = await post(`/videos/${slug}/upload/complete`).expect(202);
    expect(completed.body).toEqual({ slug, status: 'processing' });

    expect(await waitForFinalStatus(slug)).toMatchObject({
      status: 'ready',
      failure_reason: null,
      metadata: { width: 320, height: 240, video_codec: 'h264' },
    });

    const video = await get(`/videos/${slug}`).expect(200);
    const details = video.body as { title: string; duration_seconds: number };
    expect(details.title).toBe('Férias');
    expect(details.duration_seconds).toBeCloseTo(2, 0);
    expect(video.body).not.toHaveProperty('storage_key');

    const stream = await get(`/videos/${slug}/stream`).expect(302);
    const range = await fetch(stream.headers.location, {
      headers: { Range: 'bytes=0-99' },
    });
    expect(range.status).toBe(206);
    expect(range.headers.get('content-type')).toBe('video/mp4');
    expect(range.headers.get('content-range')).toBe(
      `bytes 0-99/${sample.length}`,
    );
    const firstBytes = Buffer.from(await range.arrayBuffer());
    expect(firstBytes.equals(sample.subarray(0, 100))).toBe(true);

    const download = await get(`/videos/${slug}/download`).expect(302);
    const file = await fetch(download.headers.location);
    expect(file.headers.get('content-disposition')).toContain(
      'attachment; filename="f_rias.mp4"; filename*=UTF-8\'\'f%C3%A9rias.mp4',
    );
    expect(Buffer.from(await file.arrayBuffer()).equals(sample)).toBe(true);

    const thumbnail = await get(`/videos/${slug}/thumbnail`).expect(302);
    const image = await fetch(thumbnail.headers.location);
    expect(image.headers.get('content-type')).toBe('image/jpeg');
  }, 60000);

  it('moves a file that is not a video to error', async () => {
    const content = Buffer.from('not a video'.repeat(100));
    const { slug } = await start({ file_size: content.length });
    await sendPart(slug, content);
    await post(`/videos/${slug}/upload/complete`).expect(202);

    expect(await waitForFinalStatus(slug)).toMatchObject({
      status: 'error',
      failure_reason: 'INVALID_MEDIA',
    });
    await get(`/videos/${slug}/stream`).expect(404);
  }, 60000);

  describe('POST /videos', () => {
    const body = {
      file_name: 'a.mp4',
      file_size: MAX_SIZE,
      content_type: 'video/mp4',
    };

    it('accepts 10 GiB and answers with a draft', async () => {
      const response = await post('/videos', body).expect(201);

      expect(response.body).toMatchObject({
        title: 'a',
        status: 'draft',
        part_size: UPLOAD_PART_SIZE_BYTES,
        part_count: 160,
      });
    });

    it('returns 400 above 10 GiB', async () => {
      const response = await post('/videos', {
        ...body,
        file_size: MAX_SIZE + 1,
      }).expect(400);

      expect((response.body as { error: string }).error).toBe(
        'VALIDATION_ERROR',
      );
    });

    it('returns 400 for a type that is not video', async () => {
      await post('/videos', { ...body, content_type: 'text/html' }).expect(400);
    });

    it('returns 401 without token', async () => {
      await request(app.getHttpServer()).post('/videos').send(body).expect(401);
    });

    it('is not blocked by the limit of the auth endpoints', async () => {
      for (let call = 0; call < 15; call++) {
        await post('/videos', body).expect(201);
      }
    });
  });

  describe('upload of a draft', () => {
    it('shows the missing parts and refuses to complete', async () => {
      const { slug } = await start();

      const progress = await get(`/videos/${slug}/upload`, token).expect(200);
      expect(progress.body).toMatchObject({ uploaded_parts: [] });

      const response = await post(`/videos/${slug}/upload/complete`);
      expect(response.status).toBe(409);
      expect((response.body as { error: string }).error).toBe(
        'VIDEO_UPLOAD_INCOMPLETE',
      );
    });

    it('returns 400 for a part that does not exist', async () => {
      const { slug } = await start();

      const response = await post(`/videos/${slug}/upload/part-urls`, {
        part_numbers: [2],
      }).expect(400);

      expect((response.body as { error: string }).error).toBe(
        'INVALID_PART_NUMBER',
      );
    });

    it('returns 400 for an empty list of parts', async () => {
      const { slug } = await start();

      await post(`/videos/${slug}/upload/part-urls`, {
        part_numbers: [],
      }).expect(400);
    });

    it('returns 404 to another user and 401 without token', async () => {
      const { slug } = await start();
      const other = await createUser();

      await get(`/videos/${slug}/upload`, other.token).expect(404);
      await get(`/videos/${slug}/status`, other.token).expect(404);
      await post(
        `/videos/${slug}/upload/part-urls`,
        { part_numbers: [1] },
        other.token,
      ).expect(404);
      await post(`/videos/${slug}/upload/complete`, {}, other.token).expect(
        404,
      );
      await get(`/videos/${slug}/upload`).expect(401);
      await get(`/videos/${slug}/status`).expect(401);
    });
  });

  describe('unique link', () => {
    it.each([VideoStatus.DRAFT, VideoStatus.ERROR])(
      'returns 404 for a video in %s',
      async (status) => {
        const { slug } = await createTestVideo(dataSource, {
          status,
          channel_id: channelId,
        });

        for (const path of ['', '/stream', '/download', '/thumbnail']) {
          const response = await get(`/videos/${slug}${path}`).expect(404);
          expect((response.body as { error: string }).error).toBe(
            'VIDEO_NOT_FOUND',
          );
        }
      },
    );

    it('returns 409 when completing a video that is already ready', async () => {
      const { slug } = await createTestVideo(dataSource, {
        status: VideoStatus.READY,
        channel_id: channelId,
      });

      await post(`/videos/${slug}/upload/complete`).expect(409);
    });
  });
});
