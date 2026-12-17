import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import {
  generateSampleAudio,
  generateSampleVideo,
} from '../test/video-fixtures';
import {
  InvalidMediaError,
  MediaInspectorService,
} from './media-inspector.service';

describe('MediaInspectorService (integration)', () => {
  const service = new MediaInspectorService();
  const requested: string[] = [];
  const files = new Map<string, Buffer>();
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    files.set('/video', generateSampleVideo());
    files.set('/audio', generateSampleAudio());
    files.set('/text', Buffer.from('this is not a video\n'.repeat(100)));
    server = createServer((request, response) => {
      const { pathname } = new URL(request.url!, 'http://host');
      requested.push(pathname);
      const file = files.get(pathname);
      if (!file) return response.writeHead(404).end();

      // Like the storage: ffmpeg seeks with range requests.
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
      const start = Number(range?.[1] ?? 0);
      const end = Math.min(Number(range?.[2] || Infinity), file.length - 1);
      response
        .writeHead(range ? 206 : 200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          ...(range && {
            'Content-Range': `bytes ${start}-${end}/${file.length}`,
          }),
        })
        .end(file.subarray(start, end + 1));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    files.set(
      '/playlist',
      Buffer.from(
        `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${origin}/secret\n#EXT-X-ENDLIST\n`,
      ),
    );
  }, 30000);

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('should read duration and metadata', async () => {
    const info = await service.probe(`${origin}/video`);

    expect(info.durationSeconds).toBeCloseTo(2, 0);
    expect(info.metadata).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: 10,
    });
    expect(info.metadata.container).toContain('mp4');
    expect(info.metadata.bit_rate).toBeGreaterThan(0);
  });

  it('should extract a JPEG frame', async () => {
    const url = `${origin}/video`;
    const thumbnail = await service.extractThumbnail(
      url,
      await service.probe(url),
    );

    expect(thumbnail.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(thumbnail.length).toBeGreaterThan(1000);
  });

  it('should use the first frame when the declared duration is too long', async () => {
    const url = `${origin}/video`;
    const info = await service.probe(url);

    const thumbnail = await service.extractThumbnail(url, {
      ...info,
      durationSeconds: 1000,
    });

    expect(thumbnail.length).toBeGreaterThan(1000);
  });

  it.each(['/text', '/audio'])(
    'should refuse %s as invalid media',
    async (path) => {
      await expect(service.probe(origin + path)).rejects.toThrow(
        InvalidMediaError,
      );
    },
  );

  it('should refuse a playlist without opening its addresses', async () => {
    await expect(service.probe(`${origin}/playlist`)).rejects.toThrow(
      InvalidMediaError,
    );
    expect(requested).not.toContain('/secret');
  });

  it('should treat an unavailable address as transient and hide the signature', async () => {
    const error = await service
      .probe(`${origin}/missing?X-Amz-Signature=secret-signature`)
      .catch((reason: Error) => reason);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(InvalidMediaError);
    expect(
      JSON.stringify(error, Object.getOwnPropertyNames(error)),
    ).not.toContain('secret-signature');
  });
});
