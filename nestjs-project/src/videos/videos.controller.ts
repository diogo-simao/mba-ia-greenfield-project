import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreatePartUrlsDto } from './dto/create-part-urls.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { VideoDto, VideoStatusDto } from './dto/video-response.dto';
import {
  CompletedUploadDto,
  PartUrlsDto,
  StartedUploadDto,
  UploadProgressDto,
} from './dto/video-upload-response.dto';
import { VIDEOS_RATE_LIMIT } from './videos.constants';
import { VideosService } from './videos.service';

@ApiTags('videos')
@Throttle(VIDEOS_RATE_LIMIT)
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Registers the video as a draft and opens an upload in parts. The file is not sent here: each part goes straight to storage, through the URLs of `POST /videos/{slug}/upload/part-urls`.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft registered and upload opened',
    type: StartedUploadDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid data, file above 10 GiB or type not accepted',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'The user has no channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async startUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<StartedUploadDto> {
    return this.videosService.startUpload(user.sub, dto);
  }

  @Get(':slug/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Show which parts were received',
    description: 'Used to resume an upload after a connection failure.',
  })
  @ApiResponse({
    status: 200,
    description: 'Parts already in storage',
    type: UploadProgressDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Upload already completed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'Upload expired in storage',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getUpload(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<UploadProgressDto> {
    return this.videosService.getUpload(user.sub, slug);
  }

  @Post(':slug/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get signed URLs to send parts',
    description:
      'Each part is sent with `PUT` to its URL, with exactly `size` bytes.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed URLs',
    type: PartUrlsDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid data or part number out of range',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Upload already completed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async createPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
    @Body() dto: CreatePartUrlsDto,
  ): Promise<PartUrlsDto> {
    return this.videosService.createPartUrls(user.sub, slug, dto.part_numbers);
  }

  @Post(':slug/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete the upload and start the processing',
    description:
      'Checks the parts in storage and puts the video in the processing queue. It can be called again after a failure.',
  })
  @ApiResponse({
    status: 202,
    description: 'Video in processing',
    type: CompletedUploadDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Parts are missing, or the video was already processed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'Upload expired in storage',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 503,
    description: 'Processing queue unavailable',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<CompletedUploadDto> {
    return this.videosService.completeUpload(user.sub, slug);
  }

  @Get(':slug/status')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Show the processing status to the owner',
    description: 'Works in any status, including draft and error.',
  })
  @ApiResponse({
    status: 200,
    description: 'Current status',
    type: VideoStatusDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<VideoStatusDto> {
    return this.videosService.getStatus(user.sub, slug);
  }

  @Public()
  @Get(':slug')
  @ApiOperation({
    summary: 'Show a video by its unique link',
    description: 'Only videos that finished processing are found.',
  })
  @ApiResponse({ status: 200, description: 'Video data', type: VideoDto })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getVideo(@Param('slug') slug: string): Promise<VideoDto> {
    return this.videosService.getPublicVideo(slug);
  }

  @Public()
  @Get(':slug/stream')
  @Redirect()
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a signed storage URL that accepts `Range` requests. It can be used as the `src` of a `<video>` element.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to storage' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async stream(@Param('slug') slug: string): Promise<{ url: string }> {
    return { url: await this.videosService.getStreamUrl(slug) };
  }

  @Public()
  @Get(':slug/download')
  @Redirect()
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a signed storage URL that delivers the original file as an attachment, with its original name.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to storage' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async download(@Param('slug') slug: string): Promise<{ url: string }> {
    return { url: await this.videosService.getDownloadUrl(slug) };
  }

  @Public()
  @Get(':slug/thumbnail')
  @Redirect()
  @ApiOperation({
    summary: 'Show the thumbnail of a video',
    description: 'Redirects to a signed storage URL of the JPEG image.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to storage' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async thumbnail(@Param('slug') slug: string): Promise<{ url: string }> {
    return { url: await this.videosService.getThumbnailUrl(slug) };
  }
}
