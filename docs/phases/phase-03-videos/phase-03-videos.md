---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-16T10:51:16-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-16T12:32:03-03:00"
  docs/phases/phase-03-videos/context.md: "2026-12-16T12:58:43-03:00"
  docs/phases/phase-03-videos/validation.md: "2026-12-16T12:58:43-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-16T12:47:27-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Deliver the video pipeline of the backend: a resumable upload of up to 10GB that goes straight to the object storage, the automatic draft, the background processing that extracts duration, metadata and thumbnail, and the unique link that streams and downloads the video.

---

## Step Implementations

### SI-03.1 — Dependencies, Configuration and Docker Compose Services

**Description:** Add the libraries decided in TD-01 to TD-03, the configuration namespaces of storage and queue, and the Compose services: object storage, queue and worker. Infrastructure only; the worker entry point arrives in SI-03.8.

**Technical actions:**

- Install in nestjs-project: `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.15`, `ioredis@^5.11.1`, `@aws-sdk/client-s3@^3.1191.0`, `@aws-sdk/s3-request-presigner@^3.1191.0`
- Create `src/config/storage.config.ts` (`S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`) and `src/config/queue.config.ts` (`REDIS_HOST`, `REDIS_PORT`, `QUEUE_PREFIX`) with `registerAs`; extend the Joi schema and `.env.example`
- Add to `compose.yaml`: `redis` (AOF, `noeviction`), `storage` (`pgsty/minio`, fixed tag), `storage-init` (creates the bucket once) and `video-worker`; set a memory limit on every service and let `.env` change the published ports
- Install `ffmpeg` in `Dockerfile.dev`, used by the API and by the worker
- Create `src/queue/queue.module.ts` (Redis connection) and `src/database/database.module.ts` (the TypeORM connection taken out of `AppModule`), so that the API and the worker share them

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/config/env.validation.integration-spec.ts` | Integration | The new variables have defaults that point to the Compose service names |

**Dependencies:** None

**Acceptance criteria:**

- `docker compose up -d` starts API, database, mail, queue, storage and worker, and the health checks of queue and storage pass
- The bucket `streamtube-media` exists after `docker compose up -d`, and an anonymous request to it is refused
- The existing suite still passes

---

### SI-03.2 — Storage Module

**Description:** One service that hides the S3 API from the rest of the code: multipart upload, signed URLs and the thumbnail object.

**Technical actions:**

- Create `src/storage/storage.module.ts` and `src/storage/storage.service.ts` with two `S3Client` instances: the internal endpoint for the operations and the public endpoint only for signing
- Implement the multipart operations: create, sign part URL, list parts (all pages) and complete; translate `NoSuchUpload` into `UploadNotFoundError`
- Implement the object operations: size, put, signed `GET` URL (public, with optional `Content-Disposition`) and signed `GET` URL for the internal endpoint

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/storage/storage.service.integration-spec.ts` | Integration | Against the real storage: a multipart upload through the signed URLs, listed parts, range read with 206, attachment header, refused anonymous read, unknown upload |
| `src/storage/storage.module.spec.ts` | Unit | Module compiles and resolves the service |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- An object sent in two parts through signed URLs has the same content as the original
- A signed `GET` with `Range` answers `206` with only the requested bytes
- The signed URL uses the host of `S3_PUBLIC_ENDPOINT`

---

### SI-03.3 — Video Entity and Migration

**Description:** Create the `videos` table, linked to the channel, with the status, the storage keys, the extracted data and the unique link identifier.

**Technical actions:**

- Create `src/videos/entities/video.entity.ts` as in `### Data Model`
- Create `src/videos/slug.util.ts`: 8 random bytes in base64url (11 characters)
- Generate the migration with `npm run migration:generate -- src/database/migrations/CreateVideos` and review the SQL
- Update `src/database/migrations.integration-spec.ts` for the third migration

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/entities/video.entity.integration-spec.ts` | Integration | Defaults, unique `slug`, required channel, status enum, `size_bytes` above 32 bits read as number |
| `src/videos/slug.util.spec.ts` | Unit | Length, alphabet and no repetition in a large sample |
| `src/database/migrations.integration-spec.ts` | Integration | The migration creates and removes `videos` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `npm run migration:run` creates `videos` with the foreign key to `channels` and the unique index on `slug`
- `npm run migration:revert` removes the table and the enum type
- A new video has status `draft`

---

### SI-03.4 — Start Upload with Automatic Draft

**Description:** `POST /videos` opens the multipart upload and registers the video as a draft of the user's channel. No file byte is sent to this endpoint.

**Technical actions:**

- Create `src/videos/dto/create-video.dto.ts`: name, size up to 10 GiB, accepted content type and optional title
- Add `ChannelsService.findByUserId` in `ChannelsModule`
- Create `VideosService.startUpload`: find the channel, create the multipart upload, save the draft and retry with another `slug` on a unique violation (up to 5 attempts)
- Create `src/videos/videos.controller.ts` and `src/videos/videos.module.ts`, with OpenAPI decorators and the limit of 300 requests per minute; register the module in `AppModule`
- Add the video exceptions to `src/common/exceptions/domain.exception.ts`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Slug collision retry and its limit, title from the file name, user without channel |
| `src/videos/videos.service.integration-spec.ts` | Integration | Draft saved in the right channel, with the multipart upload open in storage |
| `src/videos/videos.module.integration-spec.ts` | Integration | Module compiles with its imports |
| `test/videos.e2e-spec.ts` | E2E | 201, 400 and 401 of the endpoint |

**Dependencies:** SI-03.2, SI-03.3

**Acceptance criteria:**

- `POST /videos` with a 10,737,418,240-byte size returns `201` with `status: "draft"`, `part_size: 67108864` and `part_count: 160`
- `POST /videos` with one byte more returns `400` with `error: "VALIDATION_ERROR"`
- `POST /videos` without token returns `401`
- Without `title`, the title is the file name without the extension

---

### SI-03.5 — Part URLs and Resume

**Description:** The client asks for signed URLs for the parts and can find out what storage already received, to resume after a connection failure.

**Technical actions:**

- Create `VideosService.createPartUrls`: the video must be the user's own draft, and the part numbers must exist; each URL is signed for the exact size of the part
- Create `VideosService.getUpload`: list the parts already stored with the right size
- Expose `POST /videos/:slug/upload/part-urls` and `GET /videos/:slug/upload`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Size of the last part, part number out of range, video that is not a draft |
| `src/videos/videos.service.integration-spec.ts` | Integration | A part sent through the signed URL appears as uploaded |
| `test/videos.e2e-spec.ts` | E2E | 200, 400, 401 and 404 for a video of another user |

**Dependencies:** SI-03.4

**Acceptance criteria:**

- The signed URL receives a `PUT` without any header of ours
- After sending part 1, `GET /videos/:slug/upload` returns `uploaded_parts: [1]`
- A video of another user returns `404` with `error: "VIDEO_NOT_FOUND"`

---

### SI-03.6 — Complete Upload and Enqueue

**Description:** Close the multipart upload, move the video to `processing` and publish the job. Repeating the call after a failure at any step reaches the same result.

**Technical actions:**

- Create `src/videos/video-processing.producer.ts` with `jobId` equal to the video id, 3 attempts, exponential backoff and a time limit for the publication
- Create `VideosService.completeUpload`: compare the stored parts with the expected ones, complete, change the status with a conditional update and enqueue
- When the multipart upload no longer exists, accept it if the object is already in storage with the declared size; otherwise answer that the upload expired
- Expose `POST /videos/:slug/upload/complete` with status 202

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Repeated call, missing parts, expired upload, video already processed |
| `src/videos/videos.service.integration-spec.ts` | Integration | Status `processing` and one job in the real queue, even when called twice |
| `src/videos/video-processing.producer.integration-spec.ts` | Integration | Job options in the real queue, and the error when Redis does not answer |
| `test/videos.e2e-spec.ts` | E2E | 202 and 409 |

**Dependencies:** SI-03.5

**Acceptance criteria:**

- With all the parts, the endpoint returns `202` with `status: "processing"`
- With a missing part, it returns `409` with `error: "VIDEO_UPLOAD_INCOMPLETE"` and the video stays in `draft`
- Two calls create one job

---

### SI-03.7 — Media Inspection with ffprobe and ffmpeg

**Description:** A service that receives a URL and returns the duration, the metadata and one frame in JPEG, without downloading the file.

**Technical actions:**

- Create `src/videos/media-inspector.service.ts` with `execFile`, time limit, output limit and the allowed containers
- Read `ffprobe` as JSON: duration, dimensions, codecs, container, bit rate and frame rate
- Extract the frame at 10% of the duration; when there is no frame there, use the first one
- Separate an invalid file (`InvalidMediaError`) from a transient failure, and remove the signed URL from every error message

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/media-inspector.service.integration-spec.ts` | Integration | Real binaries: data of a generated video, JPEG frame, text file, playlist and audio refused, unreachable address treated as transient, no signature in the error |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- A 2-second video of 320x240 returns these values and a valid JPEG
- A playlist that points to another address is refused without following it
- No error message contains the signature of the URL

---

### SI-03.8 — Video Worker

**Description:** The separate process that consumes the queue, updates the database and the storage, and recovers the videos left in `processing`.

**Technical actions:**

- Create `src/videos/video-processing.service.ts`: inspect, store the thumbnail and move to `ready` with a conditional update; ignore a video that is not in `processing`
- Create `src/videos/video-processing.processor.ts`: an invalid file does not repeat; on the final failure, move to `error` with the reason
- Create `src/videos/video-recovery.service.ts`: on start, enqueue again the videos in `processing`
- Create `src/videos/videos-worker.module.ts`, `src/worker.module.ts` and `src/worker.ts` (application context with shutdown hooks), and the scripts `start:worker` and `start:worker:dev`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-processing.processor.spec.ts` | Unit | Invalid file without retry, status only changes on the final failure |
| `src/videos/video-processing.service.integration-spec.ts` | Integration | Real storage, database and binaries: `ready` with duration, metadata and thumbnail; repeated job; invalid file |
| `src/videos/video-recovery.service.integration-spec.ts` | Integration | A video in `processing` without job returns to the queue; the others do not |
| `src/worker.module.integration-spec.ts` | Integration | The worker module compiles |

**Dependencies:** SI-03.2, SI-03.3, SI-03.6, SI-03.7

**Acceptance criteria:**

- After the upload is completed, the video reaches `ready` without another request
- A text file sent as a video reaches `error` with `failure_reason: "INVALID_MEDIA"`
- Restarting the worker processes a video left in `processing`

---

### SI-03.9 — Video Link, Status, Streaming and Download

**Description:** The routes of the unique link. The public ones serve only videos in `ready`; the status route serves the owner in any status.

**Technical actions:**

- Create the response DTOs in `src/videos/dto/`
- Add to `VideosService`: `getPublicVideo`, `getStatus` and the signed URLs for stream, download and thumbnail
- Expose `GET /videos/:slug`, `/status`, `/stream`, `/download` and `/thumbnail`; the last three answer `302`
- Build `Content-Disposition` with the original file name, including accented characters

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/content-disposition.util.spec.ts` | Unit | Accents, quotes and line breaks in the file name |
| `test/videos.e2e-spec.ts` | E2E | Complete flow with the real worker: upload in parts, processing, `206`, download, thumbnail, and 404 before `ready` |

**Dependencies:** SI-03.3, SI-03.8

**Acceptance criteria:**

- `GET /videos/:slug/stream` with `Range: bytes=0-99`, following the redirect, returns `206` with 100 bytes
- `GET /videos/:slug/download` delivers the original content with `attachment` and the original name
- `GET /videos/:slug` of a draft returns `404` even for an anonymous visitor who knows the link
- `GET /videos/:slug/status` of another user returns `404`

---

### SI-03.10 — Large Upload Proof and Documentation

**Description:** A script that uploads a real file through the API, as the frontend will do, used to prove the 10GB upload; and the documents brought up to date.

**Technical actions:**

- Create `scripts/upload-video.mjs`: login, start, send the parts from disk by stream with retry, resume and complete
- Run the script with a 10GB video, measuring the memory of the API during the upload
- Export `openapi.json` and add the video requests to `api.http`
- Update `CLAUDE.md`, `nestjs-project/CLAUDE.md`, `README.md` and `docs/diagrams/software-arch.mermaid`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/openapi-export.integration-spec.ts` | Integration | The existing suite still exports the document with the video routes |

**Dependencies:** SI-03.9

**Acceptance criteria:**

- The 10GB video reaches `ready`, and the memory of the API does not grow with the file size
- After interrupting the script, running it again sends only the missing parts
- The documents mention only what exists in the code

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK | Generated by the application, because the storage key uses it before the insert |
| slug | varchar(11) | unique, not null | Identifier of the unique URL |
| channel_id | uuid | FK → channels.id, not null, `ON DELETE CASCADE` | Owner |
| title | varchar(255) | not null | |
| status | enum | not null, default `'draft'`, values: `'draft'`, `'processing'`, `'ready'`, `'error'` | PostgreSQL enum type |
| original_file_name | varchar(255) | not null | Used in the download |
| content_type | varchar(100) | not null | |
| size_bytes | bigint | not null | Declared at the start and checked at the end |
| storage_key | varchar(255) | not null | `videos/{id}/original` |
| upload_id | text | nullable | Multipart upload; cleared when completed |
| thumbnail_key | varchar(255) | nullable | `videos/{id}/thumbnail.jpg` |
| duration_seconds | double precision | nullable | Filled by the worker |
| metadata | jsonb | nullable | `{ width, height, video_codec, audio_codec, container, bit_rate, frame_rate }` |
| failure_reason | varchar(50) | nullable | `INVALID_MEDIA` or `PROCESSING_FAILED` |
| created_at | timestamp | not null, auto-generated | |
| updated_at | timestamp | not null, auto-generated | |

**Relations:** Video → Channel (many-to-one)
**Indexes:** `(slug)` — unique, `(channel_id)` — FK

**Status lifecycle:**

| From | To | Trigger |
|------|----|---------|
| — | draft | `POST /videos` |
| draft | processing | `POST /videos/:slug/upload/complete` |
| processing | ready | Worker finished |
| processing | error | Invalid file, or the last attempt failed |

---

### API Contracts

#### POST /videos (SI-03.4)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- file_name: string, required — 1 to 255 characters
- file_size: integer, required — 1 to 10737418240
- content_type: string, required — `video/mp4`, `video/quicktime`, `video/x-matroska`, `video/webm`, `video/x-msvideo`, `video/mpeg` or `video/ogg`
- title: string, optional — 1 to 255 characters

**Response 201:**
- id: string (uuid)
- slug: string
- title: string
- status: `"draft"`
- part_size: integer (bytes)
- part_count: integer

**Error responses:**
- 400 VALIDATION_ERROR: when the request body fails schema validation
- 401: when the access token is missing or invalid
- 404 CHANNEL_NOT_FOUND: when the user has no channel

---

#### GET /videos/:slug/upload (SI-03.5)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- part_size: integer
- part_count: integer
- uploaded_parts: integer[]

**Error responses:**
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 VIDEO_UPLOAD_ALREADY_COMPLETED: when the video is no longer a draft
- 410 VIDEO_UPLOAD_EXPIRED: when storage no longer has the upload

---

#### POST /videos/:slug/upload/part-urls (SI-03.5)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 to 50 different numbers, starting at 1

**Response 200:**
- expires_in: integer (seconds)
- parts: array of `{ part_number: integer, size: integer, url: string }`

The client sends each part with `PUT` to its `url`, with exactly `size` bytes.

**Error responses:**
- 400 VALIDATION_ERROR: when the request body fails schema validation
- 400 INVALID_PART_NUMBER: when a number is greater than `part_count`
- 401, 404 VIDEO_NOT_FOUND and 409 VIDEO_UPLOAD_ALREADY_COMPLETED: as in `GET /videos/:slug/upload`

---

#### POST /videos/:slug/upload/complete (SI-03.6)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 202:**
- slug: string
- status: `"processing"`

**Error responses:**
- 401, 404 VIDEO_NOT_FOUND and 410 VIDEO_UPLOAD_EXPIRED: as in `GET /videos/:slug/upload`
- 409 VIDEO_UPLOAD_INCOMPLETE: when parts are missing
- 409 VIDEO_UPLOAD_ALREADY_COMPLETED: when the video is already `ready` or `error`
- 503 PROCESSING_QUEUE_UNAVAILABLE: when the queue does not accept the job; the same call can be repeated

---

#### GET /videos/:slug/status (SI-03.9)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- slug: string
- title: string
- status: `"draft"` | `"processing"` | `"ready"` | `"error"`
- failure_reason: string | null
- duration_seconds: number | null
- metadata: object | null

**Error responses:**
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user

---

#### GET /videos/:slug (SI-03.9)

**Response 200:**
- slug: string
- title: string
- duration_seconds: number | null
- metadata: object
- channel: `{ name: string, nickname: string }`
- created_at: string (ISO 8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:slug/stream, GET /videos/:slug/download, GET /videos/:slug/thumbnail (SI-03.9)

**Response 302:** `Location` with the signed storage URL. Storage answers `Range` requests with `206`. The download URL answers with `Content-Disposition: attachment` and the original file name.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

### Authorization Matrix

| Endpoint | Public | Authenticated | Notes |
|----------|--------|---------------|-------|
| POST /videos | | ✓ | The video belongs to the channel of the user |
| GET /videos/:slug/upload | | ✓ | Owner only; others get 404 |
| POST /videos/:slug/upload/part-urls | | ✓ | Owner only; others get 404 |
| POST /videos/:slug/upload/complete | | ✓ | Owner only; others get 404 |
| GET /videos/:slug/status | | ✓ | Owner only; others get 404 |
| GET /videos/:slug | ✓ | | Only videos in `ready` |
| GET /videos/:slug/stream | ✓ | | Only videos in `ready` |
| GET /videos/:slug/download | ✓ | | Only videos in `ready` |
| GET /videos/:slug/thumbnail | ✓ | | Only videos in `ready` |

---

### Error Catalog

The response format is inherited from phase-02-auth/TD-07: `{ statusCode, error, message }`.

| Code | HTTP | When |
|------|------|------|
| VALIDATION_ERROR | 400 | Invalid body, size above 10 GiB or content type not accepted |
| INVALID_PART_NUMBER | 400 | Part number greater than `part_count` |
| CHANNEL_NOT_FOUND | 404 | Authenticated user without a channel |
| VIDEO_NOT_FOUND | 404 | Unknown video, video of another user, or video not `ready` on a public route |
| VIDEO_UPLOAD_INCOMPLETE | 409 | Completing with missing parts |
| VIDEO_UPLOAD_ALREADY_COMPLETED | 409 | Upload operation on a video that is no longer a draft |
| VIDEO_UPLOAD_EXPIRED | 410 | The multipart upload no longer exists in storage |
| PROCESSING_QUEUE_UNAVAILABLE | 503 | The queue did not accept the job |

---

### Events/Messages

#### `process-video` (queue `video-processing`)

**Payload:** `{ videoId: string }`
**Producer:** `VideoProcessingProducer` — called by the API when the upload is completed, and by the worker on start for the videos still in `processing`
**Consumer:** `VideoProcessingProcessor`, in the `video-worker` service
**Trigger:** video moved to `processing`
**Delivery semantics:** at least once. `jobId` equal to the video id avoids two jobs for the same video. 3 attempts with exponential backoff starting at 5 seconds. An invalid file is not repeated. Finished jobs are removed from the queue, because the result is in the database.

---

## Dependency Map

```
SI-03.1 (no deps)
├── SI-03.2
├── SI-03.3
└── SI-03.7

SI-03.2 + SI-03.3
└── SI-03.4
    └── SI-03.5
        └── SI-03.6

SI-03.2 + SI-03.3 + SI-03.6 + SI-03.7
└── SI-03.8
    └── SI-03.9
        └── SI-03.10
```

Linearized implementation order: SI-03.1 → SI-03.2, SI-03.3, SI-03.7 (parallel) → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.8 → SI-03.9 → SI-03.10

## Deliverables

- [x] Upload of up to 10GB straight to the object storage, in parts, with resume
- [x] Draft registered automatically when the upload starts
- [x] Queue, object storage and worker running in Docker Compose with the backend
- [x] Duration, metadata and thumbnail extracted automatically after the upload
- [x] Status `draft` → `processing` → `ready` or `error` in the database
- [x] Unique URL per video, guaranteed by a unique index
- [x] Streaming with range requests and `206`
- [x] Download with the original file name
- [x] Migration that creates `videos` linked to `channels`
- [x] `CLAUDE.md` files, `README.md`, architecture diagram and `openapi.json` up to date
- [x] All tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [x] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e -- --runInBand`)
- [x] Type/compilation check passes (`docker compose exec nestjs-api npx tsc --noEmit`)
- [x] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [x] Project builds successfully (`docker compose exec nestjs-api npm run build`)
