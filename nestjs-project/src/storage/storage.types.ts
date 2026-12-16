export interface StoredPart {
  partNumber: number;
  size: number;
  etag: string;
}

export interface SignedGetOptions {
  expiresIn: number;
  contentDisposition?: string;
}

/** The multipart upload was completed, aborted or expired in storage. */
export class UploadNotFoundError extends Error {
  constructor() {
    super('Multipart upload not found in storage');
    this.name = 'UploadNotFoundError';
  }
}
