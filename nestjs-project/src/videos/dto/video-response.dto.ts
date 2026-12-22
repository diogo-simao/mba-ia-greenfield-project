import { ApiProperty } from '@nestjs/swagger';
import { VideoFailureReason, VideoStatus } from '../videos.types';

export class VideoMetadataDto {
  @ApiProperty({ example: 1920 })
  width: number;

  @ApiProperty({ example: 1080 })
  height: number;

  @ApiProperty({ example: 'h264' })
  video_codec: string;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ example: 'mov,mp4,m4a,3gp,3g2,mj2' })
  container: string;

  @ApiProperty({ type: Number, nullable: true, example: 4500000 })
  bit_rate: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 29.97 })
  frame_rate: number | null;
}

export class VideoChannelDto {
  @ApiProperty({ example: 'John' })
  name: string;

  @ApiProperty({ example: 'john_doe' })
  nickname: string;
}

export class VideoDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  slug: string;

  @ApiProperty({ example: 'My first video' })
  title: string;

  @ApiProperty({ type: Number, nullable: true, example: 212.5 })
  duration_seconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty({ type: VideoChannelDto })
  channel: VideoChannelDto;

  @ApiProperty({ format: 'date-time' })
  created_at: Date;
}

export class VideoStatusDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  slug: string;

  @ApiProperty({ example: 'My first video' })
  title: string;

  @ApiProperty({ enum: VideoStatus })
  status: VideoStatus;

  @ApiProperty({ enum: VideoFailureReason, nullable: true })
  failure_reason: VideoFailureReason | null;

  @ApiProperty({ type: Number, nullable: true, example: 212.5 })
  duration_seconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;
}
