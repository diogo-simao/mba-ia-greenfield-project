import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../videos.types';

export class StartedUploadDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  slug: string;

  @ApiProperty({ example: 'My first video' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({
    example: 67108864,
    description: 'Size of each part in bytes; the last one may be smaller',
  })
  part_size: number;

  @ApiProperty({ example: 160 })
  part_count: number;
}

export class UploadProgressDto {
  @ApiProperty({ example: 67108864 })
  part_size: number;

  @ApiProperty({ example: 160 })
  part_count: number;

  @ApiProperty({
    type: [Number],
    example: [1, 2, 3],
    description: 'Parts that storage already has; the others must be sent',
  })
  uploaded_parts: number[];
}

export class PartUrlDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({ example: 67108864, description: 'Exact size of the part' })
  size: number;

  @ApiProperty({ description: 'Signed storage URL that receives the PUT' })
  url: string;
}

export class PartUrlsDto {
  @ApiProperty({
    example: 3600,
    description: 'Validity of the URLs, in seconds',
  })
  expires_in: number;

  @ApiProperty({ type: [PartUrlDto] })
  parts: PartUrlDto[];
}

export class CompletedUploadDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  slug: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.PROCESSING })
  status: VideoStatus;
}
