import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  ListPartsCommandOutput,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import storageConfig from '../config/storage.config';
import {
  SignedGetOptions,
  StoredPart,
  UploadNotFoundError,
} from './storage.types';

function rethrowUploadNotFound(error: unknown): never {
  if (error instanceof S3ServiceException && error.name === 'NoSuchUpload') {
    throw new UploadNotFoundError();
  }
  throw error;
}

@Injectable()
export class StorageService implements OnModuleDestroy {
  private readonly bucket: string;
  private readonly internalClient: S3Client;
  // Only signs: the signature covers the host that the browser will call.
  private readonly publicClient: S3Client;

  constructor(
    @Inject(storageConfig.KEY) config: ConfigType<typeof storageConfig>,
  ) {
    const createClient = (endpoint: string) =>
      new S3Client({
        endpoint,
        region: config.region,
        forcePathStyle: true,
        // Otherwise the signed URLs would demand a checksum from the client.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        credentials: {
          accessKeyId: config.accessKey,
          secretAccessKey: config.secretKey,
        },
      });

    this.bucket = config.bucket;
    this.internalClient = createClient(config.endpoint);
    this.publicClient = createClient(config.publicEndpoint);
  }

  onModuleDestroy(): void {
    this.internalClient.destroy();
    this.publicClient.destroy();
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.internalClient.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!UploadId) throw new Error('Storage did not return an upload id');
    return UploadId;
  }

  async signUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    size: number,
    expiresIn: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        ContentLength: size,
      }),
      { expiresIn },
    );
  }

  async listParts(key: string, uploadId: string): Promise<StoredPart[]> {
    const parts: StoredPart[] = [];
    try {
      // `paginateListParts` only stops without a next marker, and MinIO always
      // sends one: the loop would never end.
      let page: ListPartsCommandOutput | undefined;
      do {
        page = await this.internalClient.send(
          new ListPartsCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: page?.NextPartNumberMarker,
          }),
        );
        for (const part of page.Parts ?? []) {
          parts.push({
            partNumber: part.PartNumber!,
            size: part.Size!,
            etag: part.ETag!,
          });
        }
      } while (page.IsTruncated);
    } catch (error) {
      rethrowUploadNotFound(error);
    }
    return parts;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: StoredPart[],
  ): Promise<void> {
    try {
      await this.internalClient.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map(({ partNumber, etag }) => ({
              PartNumber: partNumber,
              ETag: etag,
            })),
          },
        }),
      );
    } catch (error) {
      rethrowUploadNotFound(error);
    }
  }

  async getObjectSize(key: string): Promise<number | null> {
    try {
      const { ContentLength } = await this.internalClient.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return ContentLength ?? null;
    } catch (error) {
      if (error instanceof NotFound) return null;
      throw error;
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.internalClient.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** URL for the browser, with the public host. */
  async signPublicGet(key: string, options: SignedGetOptions): Promise<string> {
    return this.signGet(this.publicClient, key, options);
  }

  /** URL for processes inside the Compose network, such as ffmpeg. */
  async signInternalGet(
    key: string,
    options: SignedGetOptions,
  ): Promise<string> {
    return this.signGet(this.internalClient, key, options);
  }

  private async signGet(
    client: S3Client,
    key: string,
    { expiresIn, contentDisposition }: SignedGetOptions,
  ): Promise<string> {
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: contentDisposition,
      }),
      { expiresIn },
    );
  }
}
