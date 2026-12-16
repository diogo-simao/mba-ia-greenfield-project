import { execFile } from 'child_process';
import { promisify } from 'util';
import { Injectable } from '@nestjs/common';
import { ALLOWED_DEMUXERS, THUMBNAIL_MAX_WIDTH } from './videos.constants';
import type { VideoMetadata } from './videos.types';

const execFileAsync = promisify(execFile);

const COMMAND_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 20 * 1024 ** 2;
const THUMBNAIL_POSITION = 0.1;
// What ffmpeg prints when the content itself is the problem.
const INVALID_MEDIA_OUTPUT = /Invalid data found|not on whitelist/i;

export interface MediaInfo {
  durationSeconds: number | null;
  metadata: VideoMetadata;
  videoStreamIndex: number;
}

interface ProbeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  avg_frame_rate?: string;
  disposition?: { attached_pic?: number };
}

interface ProbeOutput {
  format?: { format_name?: string; duration?: string; bit_rate?: string };
  streams?: ProbeStream[];
}

/** The file is not a video that can be processed: repeating does not help. */
export class InvalidMediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMediaError';
  }
}

function toPositiveNumber(value: string | undefined): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseFrameRate(value: string | undefined): number | null {
  const [numerator, denominator = '1'] = (value ?? '').split('/');
  const rate = toPositiveNumber(
    String(Number(numerator) / Number(denominator)),
  );
  return rate && Math.round(rate * 100) / 100;
}

/**
 * Reads a video from a URL with ffprobe and ffmpeg. They fetch only the byte
 * ranges that they need, so the file is never downloaded.
 */
@Injectable()
export class MediaInspectorService {
  async probe(url: string): Promise<MediaInfo> {
    const stdout = await this.run('ffprobe', url, [
      ...this.inputOptions(),
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      url,
    ]);
    const { format, streams = [] } = JSON.parse(
      stdout.toString(),
    ) as ProbeOutput;

    const video = streams.find(
      (stream) =>
        stream.codec_type === 'video' && !stream.disposition?.attached_pic,
    );
    if (!video?.codec_name || !video.width || !video.height) {
      throw new InvalidMediaError('The file has no video stream');
    }
    const audio = streams.find((stream) => stream.codec_type === 'audio');

    return {
      durationSeconds:
        toPositiveNumber(format?.duration) ?? toPositiveNumber(video.duration),
      videoStreamIndex: video.index,
      metadata: {
        width: video.width,
        height: video.height,
        video_codec: video.codec_name,
        audio_codec: audio?.codec_name ?? null,
        container: format?.format_name ?? 'unknown',
        bit_rate: toPositiveNumber(format?.bit_rate),
        frame_rate: parseFrameRate(video.avg_frame_rate),
      },
    };
  }

  async extractThumbnail(url: string, info: MediaInfo): Promise<Buffer> {
    const position = (info.durationSeconds ?? 0) * THUMBNAIL_POSITION;
    const frame = await this.extractFrame(url, info, position);
    if (frame.length > 0) return frame;

    // The declared duration may be longer than the content.
    const firstFrame = await this.extractFrame(url, info, 0);
    if (firstFrame.length > 0) return firstFrame;
    throw new InvalidMediaError('No frame could be read from the video');
  }

  private extractFrame(
    url: string,
    info: MediaInfo,
    position: number,
  ): Promise<Buffer> {
    return this.run('ffmpeg', url, [
      ...this.inputOptions(),
      '-nostdin',
      '-ss',
      position.toFixed(3),
      '-i',
      url,
      '-map',
      `0:${info.videoStreamIndex}`,
      '-frames:v',
      '1',
      '-vf',
      `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ]);
  }

  private inputOptions(): string[] {
    return [
      '-v',
      'error',
      '-protocol_whitelist',
      'http,https,tcp,tls',
      '-format_whitelist',
      ALLOWED_DEMUXERS,
    ];
  }

  private async run(
    command: 'ffprobe' | 'ffmpeg',
    url: string,
    args: string[],
  ): Promise<Buffer> {
    try {
      const { stdout } = await execFileAsync(command, args, {
        encoding: 'buffer',
        timeout: COMMAND_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
      });
      return stdout;
    } catch (error) {
      // The original error carries the command line, and so the signed URL.
      const { stderr, killed, code } = error as {
        stderr?: Buffer;
        killed?: boolean;
        code?: number | string;
      };
      const output = (stderr?.toString() ?? '').replaceAll(url, '[input]');
      const message = `${command} failed (${killed ? 'timeout' : `code ${code}`}): ${output.trim()}`;
      throw INVALID_MEDIA_OUTPUT.test(output)
        ? new InvalidMediaError(message)
        : new Error(message);
    }
  }
}
