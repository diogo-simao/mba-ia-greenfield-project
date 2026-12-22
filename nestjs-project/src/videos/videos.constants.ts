export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 ** 3;
export const UPLOAD_PART_SIZE_BYTES = 64 * 1024 ** 2;
export const MAX_PART_URLS_PER_REQUEST = 50;

export const PART_URL_EXPIRATION_SECONDS = 60 * 60;
// Longer than the playback: the player keeps using the same signed URL.
export const PLAYBACK_URL_EXPIRATION_SECONDS = 6 * 60 * 60;
export const PROCESSING_URL_EXPIRATION_SECONDS = 60 * 60;

export const SLUG_LENGTH = 11;
export const MAX_SLUG_ATTEMPTS = 5;

export const ACCEPTED_CONTENT_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/x-matroska',
  'video/webm',
  'video/x-msvideo',
  'video/mpeg',
  'video/ogg',
];

// ffmpeg demuxers of the accepted types. Leaves out playlists (HLS, concat),
// which would make ffmpeg open other addresses or local files.
export const ALLOWED_DEMUXERS = 'mov,matroska,webm,avi,mpeg,mpegts,ogg';

export const THUMBNAIL_CONTENT_TYPE = 'image/jpeg';
export const THUMBNAIL_MAX_WIDTH = 1280;

export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';
export const PROCESSING_ATTEMPTS = 3;
export const PROCESSING_BACKOFF_MS = 5_000;
export const ENQUEUE_TIMEOUT_MS = 5_000;

export const VIDEOS_RATE_LIMIT = { default: { limit: 300, ttl: 60_000 } };
