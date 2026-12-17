import { randomBytes, randomUUID } from 'crypto';
import { putToSignedUrl } from '../test/video-fixtures';
import storageConfig from '../config/storage.config';
import { StorageService } from './storage.service';
import { UploadNotFoundError } from './storage.types';

const MIN_PART_SIZE = 5 * 1024 ** 2;

describe('StorageService (integration)', () => {
  const config = storageConfig();
  let service: StorageService;

  beforeAll(() => {
    service = new StorageService(config);
  });

  afterAll(() => {
    service.onModuleDestroy();
  });

  const newKey = () => `videos/test-${randomUUID()}/original`;

  it('should rebuild the file sent in parts through signed URLs', async () => {
    const key = newKey();
    const first = randomBytes(MIN_PART_SIZE);
    const last = randomBytes(100);
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');

    for (const [index, body] of [first, last].entries()) {
      const url = await service.signUploadPart(
        key,
        uploadId,
        index + 1,
        body.length,
        60,
      );
      expect((await putToSignedUrl(url, body)).status).toBe(200);
    }

    const parts = await service.listParts(key, uploadId);
    expect(parts.map(({ partNumber, size }) => [partNumber, size])).toEqual([
      [1, MIN_PART_SIZE],
      [2, 100],
    ]);

    await service.completeMultipartUpload(key, uploadId, parts);
    expect(await service.getObjectSize(key)).toBe(MIN_PART_SIZE + 100);

    const url = await service.signPublicGet(key, { expiresIn: 60 });
    const response = await fetch(url);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    const stored = Buffer.from(await response.arrayBuffer());
    expect(stored.equals(Buffer.concat([first, last]))).toBe(true);
  }, 30000);

  it('should refuse a part with a size different from the signed one', async () => {
    const key = newKey();
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    const url = await service.signUploadPart(key, uploadId, 1, 10, 60);

    expect((await putToSignedUrl(url, Buffer.alloc(20))).status).toBe(403);
    expect(await service.listParts(key, uploadId)).toEqual([]);
  });

  it('should answer a range request with 206 and only the requested bytes', async () => {
    const key = newKey();
    await service.putObject(key, Buffer.from('0123456789'), 'text/plain');
    const url = await service.signPublicGet(key, { expiresIn: 60 });

    const response = await fetch(url, { headers: { Range: 'bytes=2-5' } });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await response.text()).toBe('2345');
  });

  it('should deliver the requested Content-Disposition', async () => {
    const key = newKey();
    await service.putObject(key, Buffer.from('x'), 'text/plain');
    const url = await service.signPublicGet(key, {
      expiresIn: 60,
      contentDisposition: 'attachment; filename="a.txt"',
    });

    const response = await fetch(url);

    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="a.txt"',
    );
  });

  it('should refuse an anonymous read', async () => {
    const key = newKey();
    await service.putObject(key, Buffer.from('x'), 'text/plain');

    const response = await fetch(`${config.endpoint}/${config.bucket}/${key}`);

    expect(response.status).toBe(403);
  });

  it('should return null for the size of a missing object', async () => {
    expect(await service.getObjectSize(newKey())).toBeNull();
  });

  it('should throw UploadNotFoundError for an unknown upload', async () => {
    const key = newKey();
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    const url = await service.signUploadPart(key, uploadId, 1, 3, 60);
    await putToSignedUrl(url, Buffer.alloc(3));
    const parts = await service.listParts(key, uploadId);
    await service.completeMultipartUpload(key, uploadId, parts);

    await expect(service.listParts(key, uploadId)).rejects.toThrow(
      UploadNotFoundError,
    );
  });

  it('should sign with the public host', async () => {
    const otherService = new StorageService({
      ...config,
      publicEndpoint: 'https://media.example.com',
    });

    const publicUrl = await otherService.signPublicGet('a', { expiresIn: 60 });
    const partUrl = await otherService.signUploadPart('a', 'id', 1, 1, 60);
    const internalUrl = await otherService.signInternalGet('a', {
      expiresIn: 60,
    });

    expect(new URL(publicUrl).origin).toBe('https://media.example.com');
    expect(new URL(partUrl).origin).toBe('https://media.example.com');
    expect(new URL(internalUrl).origin).toBe(new URL(config.endpoint).origin);
    otherService.onModuleDestroy();
  });
});
