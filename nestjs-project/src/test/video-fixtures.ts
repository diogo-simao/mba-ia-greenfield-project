import { execFileSync } from 'child_process';
import { randomUUID } from 'crypto';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { generateSlug } from '../videos/slug.util';
import { createTestDataSource } from './create-test-data-source';

/** Real services of the Compose network, for tests of the videos domain. */
export const videoTestImports = () => [
  ConfigModule.forRoot({ isGlobal: true, load: [queueConfig, storageConfig] }),
  TypeOrmModule.forRoot(createTestDataSource([User, Channel, Video]).options),
];

function generateMedia(extension: string, args: string[]): Buffer {
  const directory = mkdtempSync(join(tmpdir(), 'streamtube-'));
  const path = join(directory, `sample.${extension}`);
  try {
    execFileSync('ffmpeg', ['-v', 'error', ...args, path]);
    return readFileSync(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** 2 seconds, 320x240, 10 frames per second, H.264 and AAC. */
export const generateSampleVideo = () =>
  generateMedia('mp4', [
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=2:size=320x240:rate=10',
    '-f',
    'lavfi',
    '-i',
    'sine=duration=2',
    '-pix_fmt',
    'yuv420p',
  ]);

export const generateSampleAudio = () =>
  generateMedia('m4a', ['-f', 'lavfi', '-i', 'sine=duration=1']);

/** Sends a part as the browser does: a PUT to the signed URL, nothing else. */
export const putToSignedUrl = (url: string, content: Buffer) =>
  fetch(url, { method: 'PUT', body: new Uint8Array(content) });

let counter = 0;

export async function createTestChannel(
  dataSource: DataSource,
): Promise<Channel> {
  const suffix = `${process.pid}_${++counter}`;
  const user = await dataSource.getRepository(User).save({
    email: `video_${suffix}@example.com`,
    password: 'hashed',
  });
  return dataSource.getRepository(Channel).save({
    name: 'Channel',
    nickname: `video_${suffix}`,
    user_id: user.id,
  });
}

export async function createTestVideo(
  dataSource: DataSource,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const id = overrides.id ?? randomUUID();
  const channelId =
    overrides.channel_id ?? (await createTestChannel(dataSource)).id;
  const repository = dataSource.getRepository(Video);
  await repository.insert({
    id,
    slug: generateSlug(),
    channel_id: channelId,
    title: 'Sample',
    original_file_name: 'sample.mp4',
    content_type: 'video/mp4',
    size_bytes: 1000,
    storage_key: `videos/${id}/original`,
    ...overrides,
  } as Video);
  return repository.findOneByOrFail({ id });
}
