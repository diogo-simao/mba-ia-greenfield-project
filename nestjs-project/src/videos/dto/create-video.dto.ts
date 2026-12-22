import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ACCEPTED_CONTENT_TYPES,
  MAX_VIDEO_SIZE_BYTES,
} from '../videos.constants';

export class CreateVideoDto {
  /** Name of the file on the user's computer, used again in the download. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  file_name: string;

  /** Exact size of the file in bytes, up to 10 GiB. */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  file_size: number;

  /** MIME type of the file. */
  @IsIn(ACCEPTED_CONTENT_TYPES)
  content_type: string;

  /** Without a title, the file name without its extension is used. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title?: string;
}
