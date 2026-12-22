---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-16
scope_description: "Backend foundation for video upload and processing: object-storage usage (bucket, keys, presigned URLs), message queue, direct-to-storage resumable upload up to 10GB, video worker runtime, FFmpeg/ffprobe invocation, unique public URL, range streaming and download, and the video status lifecycle with failure handling."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers the upload endpoints, the object-storage integration, the job queue, the video worker, and the streaming/download endpoints.
- `next-frontend/` — No open decision. The Phase 03 bullets in `docs/project-plan.md` describe no screen; the player, the watch page and the download button belong to Phase 05, and the video management panel to Phase 04.

_Given by the architecture (not reopened here):_ object storage is S3-compatible (`docs/diagrams/software-arch.mermaid`: "Object Storage (S3 / MinIO)"), the worker uses FFmpeg, and the frontend streams directly from storage. The queue technology is marked `TBD` in the same diagram and is decided in TD-01.

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** Video processing must run outside the HTTP request. The architecture has a "Message Queue (TBD)" container between the API and the Video Worker. The load is one job type, few and long jobs (seconds to minutes), with retry on transient failure and no job lost when the worker dies. The project already runs PostgreSQL and NestJS 11 in Docker Compose.

**Options:**

### Option A: BullMQ on Redis (`@nestjs/bullmq`)
- Redis-backed job queue with an official NestJS integration. A lock per job is renewed while the job runs, and a stalled checker returns the job to the queue when the worker dies.
- **Pros:** Official NestJS module (`@Processor`, `WorkerHost`, `@InjectQueue`). Retry with exponential backoff, deduplication by `jobId`, graceful shutdown and unrecoverable errors are built in. Lock renewal fits long jobs. Redis is light (the Alpine image is ~41 MB) and gives the architecture a real queue container.
- **Cons:** Adds Redis to the stack, which needs `maxmemory-policy noeviction` and AOF persistence to not lose jobs. Enqueueing is not in the same transaction as the database write, so a crash between the two must be handled.

### Option B: RabbitMQ (`@nestjs/microservices` or `@golevelup/nestjs-rabbitmq`)
- AMQP broker with exchanges, acknowledgements and dead-letter queues.
- **Pros:** Mature broker, routing and fan-out, language-agnostic consumers.
- **Cons:** Delayed retry with backoff has to be assembled with TTL and dead-letter exchanges. Long jobs depend on the consumer acknowledgement timeout (30 minutes by default). Heavier container. Routing features have no use with a single job type. The current `@golevelup/nestjs-rabbitmq` major requires a newer NestJS 11 patch than the one locked in the project.

### Option C: pg-boss on the existing PostgreSQL
- Job queue on PostgreSQL tables using `SKIP LOCKED`.
- **Pros:** No new container. The job can be created in the same transaction as the status change, which removes the gap described in Option A.
- **Cons:** No official NestJS module. Puts queue polling on the main database. Departs from the architecture, which shows the queue as its own container.

**Recommendation:** **Option A (BullMQ on Redis)** — It is the only option with an official NestJS integration and everything this job needs (backoff, lock renewal for long jobs, deduplication, recovery of stalled jobs) without extra assembly, and it fills the queue container that the architecture diagram left open. The lack of a shared transaction is real and is addressed in TD-08.

**Decision:** A (BullMQ on Redis) — the API and the worker share the queue `video-processing`. The Compose service is `redis`, with AOF persistence and `noeviction`.
**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.15`, `ioredis@^5.11.1`

**Note:** `ioredis` stays in the 5.x line: the latest major is 6, which BullMQ accepts, but `typeorm@0.3` declares `ioredis@^5.0.4` as an optional peer dependency and npm refuses to install both.

---

## TD-02: Upload Strategy for Files up to 10GB

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** A 10GB body crossing the NestJS process would hold a connection for a long time, double the network traffic and, if buffered, exhaust memory. The project plan also asks for an upload that can be resumed after a connection failure. The S3 API limits a single `PUT` to 5 GiB and a multipart upload to 10,000 parts of 5 MiB to 5 GiB each.

**Options:**

### Option A: S3 multipart upload with presigned part URLs
- The API creates the multipart upload and signs one URL per part. The client sends each part straight to storage. The API lists the received parts and completes the upload.
- **Pros:** No video byte passes through the API. Each part is retried on its own, and `ListParts` says what is missing, so the upload resumes after a failure. Parts can be sent in parallel. Works on AWS S3 and on MinIO.
- **Cons:** More steps for the client (start, get URLs, send parts, complete). Abandoned uploads leave parts in storage, so an expiration rule is needed.

### Option B: Single presigned PUT
- The API signs one `PUT` URL and the client sends the whole file.
- **Pros:** Simplest contract: one request.
- **Cons:** S3 limits a single `PUT` to 5 GiB, so 10GB is not possible. A connection failure restarts the upload from zero.

### Option C: Streaming through the API (multipart/form-data piped to storage)
- The API receives the request stream and forwards it to storage without buffering the whole file.
- **Pros:** One endpoint, and the API can inspect the bytes.
- **Cons:** All the traffic passes through the API, which is what the capability wants to avoid. No resume. Long connections compete with the other endpoints.

### Option D: tus protocol server
- Resumable-upload protocol, with a server component that writes to S3.
- **Pros:** Resume is standardized, and ready-made clients exist.
- **Cons:** The bytes still pass through a server of ours (the API or one more container). Another protocol and dependency to get what multipart already offers.

**Recommendation:** **Option A (multipart with presigned part URLs)** — It is the only option that supports 10GB, resumes after a failure and keeps the bytes out of the API. The part size is fixed by the server at 64 MiB: 10 GiB becomes 160 parts, far from the 10,000 limit, and a failure resends at most 64 MiB. The client does not report ETags: the API reads the parts from storage with `ListParts`, so it checks the real size instead of trusting the client.

**Decision:** A (S3 multipart with presigned part URLs) — the limit is 10 GiB (10,737,418,240 bytes), parts have 64 MiB, and the part URLs expire in 1 hour. The client asks for the URLs in batches of up to 50.
**Libraries:** `@aws-sdk/client-s3@^3.1191.0`, `@aws-sdk/s3-request-presigner@^3.1191.0`

**Note:** The video endpoints override the inherited global limit of 10 requests per minute with 300 per minute per IP (`@Throttle`), because the upload asks for URLs in batches and a player opens thumbnails and streams. The auth endpoints keep their limit.

---

## TD-03: Object Storage Organization and Access

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage is S3-compatible by architecture; what is open is how to use it: buckets, keys, client library and the endpoint used in signed URLs. The signature covers the host, and inside Docker the API reaches storage by the service name (`storage:9000`), which the user's browser cannot resolve. There is also a supply problem: the official MinIO repository was archived in April 2026 and the `minio/minio` image can no longer be pulled (checked on 2026-12-16: Docker Hub and Quay answer 401, `dl.min.io` answers 410).

**Options:**

### Option A: One private bucket, keys by video id, AWS SDK v3, two endpoints
- Bucket `streamtube-media`, keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`. `@aws-sdk/client-s3` with `@aws-sdk/s3-request-presigner`. One client for the internal endpoint and another, used only for signing, for the public endpoint.
- **Pros:** Everything about a video is under one prefix. Keys never depend on the file name sent by the user. Nothing is public: each access needs a signed URL. The same code works on AWS S3 by changing environment variables.
- **Cons:** Two endpoints to configure. Thumbnails also need a signed URL.

### Option B: Two buckets (private videos, public thumbnails)
- **Pros:** Thumbnails can be served and cached without a signature.
- **Cons:** Two policies to keep. Thumbnails of videos that are not published yet would be public, and visibility is only defined in Phase 04.

### Option C: Same as A, with the `minio` client library
- **Pros:** Smaller package.
- **Cons:** The vendor has ended the maintenance of the product. Ties the code to one S3 implementation, while the architecture says S3 / MinIO.

**Recommendation:** **Option A (one private bucket, AWS SDK v3, two endpoints)** — It keeps every file private until Phase 04 defines visibility, and it does not tie the code to MinIO. For the local container, use `pgsty/minio`, the community fork of MinIO, with a fixed release tag: it is S3-compatible, has versioned images and includes the `mc` client used in the health check and in the bucket creation. The image is only a development dependency, so replacing it does not touch the code.

**Decision:** A (One private bucket, AWS SDK v3, two endpoints) — bucket `streamtube-media`, keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`. The bucket is created by a one-shot Compose service, not by the application.
**Libraries:** `@aws-sdk/client-s3@^3.1191.0`, `@aws-sdk/s3-request-presigner@^3.1191.0`

**Note:** Abandoned multipart uploads expire in storage after 7 days. In the local container this is the MinIO setting `MINIO_API_STALE_UPLOADS_EXPIRY`; on AWS S3 it is the lifecycle rule `AbortIncompleteMultipartUpload`.

---

## TD-04: Video Worker Runtime

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The architecture shows the Video Worker as its own container that reads from the queue and writes to the database and storage. It needs the `Video` entity, the configuration and the storage client that the API also uses.

**Options:**

### Option A: Separate container, same codebase, its own entry point
- `src/worker.ts` starts a NestJS application context (no HTTP server) with a `WorkerModule`. The Compose file has one more service with the same image and a different command.
- **Pros:** Processing cannot slow the API down, and each container has its own memory limit. Entities, configuration and storage are shared without duplication. The worker can be scaled alone.
- **Cons:** The image carries FFmpeg for both services.

### Option B: Consumer inside the API process
- **Pros:** Nothing new to run.
- **Cons:** FFmpeg competes with the HTTP requests for CPU and memory, and an API restart stops the processing. Contradicts the architecture.

### Option C: Separate project (`video-worker/`)
- **Pros:** Full isolation, with its own dependencies.
- **Cons:** Duplicates the entity, the configuration and the storage client, or requires a shared package in a monorepo that has none.

**Recommendation:** **Option A (separate container, same codebase)** — It follows the architecture, isolates the heavy work and avoids duplicating the entity and the configuration.

**Decision:** A (Separate container, same codebase, its own entry point) — Compose service `video-worker`, entry point `src/worker.ts`, one job at a time per container.

---

## TD-05: FFmpeg and ffprobe Invocation

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The worker needs the duration and the metadata (`ffprobe`) and one frame (`ffmpeg`) from files of up to 10GB. Two points are open: how to call the binaries and how they read the file. Uploaded files are not trusted: FFmpeg also reads playlists that point to other addresses or local files.

**Options:**

### Option A: Binaries called with `execFile`, reading from storage by signed URL
- `node:child_process` with an argument array, a timeout and an output limit. The input is a signed URL to the internal endpoint, and FFmpeg seeks with HTTP range requests.
- **Pros:** No dependency. Only the needed ranges are read, so a 10GB file is neither downloaded nor written to the worker's disk. Without a shell, there is no command injection. The accepted container formats are restricted with `-format_whitelist`, which blocks playlists.
- **Cons:** The argument list and the JSON reading are ours to maintain. Depends on storage answering range requests (S3 and MinIO do).

### Option B: `fluent-ffmpeg`
- **Pros:** Fluent API and many examples.
- **Cons:** The package is deprecated on npm. It would be a dependency without maintenance for two short commands.

### Option C: Download to a temporary file, then run the binaries
- **Pros:** Does not depend on range requests. Fast seek on local disk.
- **Cons:** Up to 10GB of disk and network traffic per job, with cleanup after a failure. It costs more the larger the file is, for reading a small part of it.

**Recommendation:** **Option A (`execFile` with a signed URL)** — The cost of the job stops depending on the size of the file, and it needs no library. FFmpeg comes from the Debian package of the base image.

**Decision:** A (`execFile` with a signed URL) — metadata: width, height, video codec, audio codec, container, bit rate and frame rate. The thumbnail is a JPEG up to 1280 pixels wide, from the frame at 10% of the duration.

**Note:** Accepted types are MP4, QuickTime, Matroska, WebM, AVI, MPEG and Ogg. Any other type is refused when the upload starts, and the same containers are the only ones FFmpeg may open.

---

## TD-06: Unique Video URL

**Scope:** Backend

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a short and unique URL. The identifier appears in public, so it should not reveal how many videos exist nor allow guessing others: Phase 04 brings videos that are accessible only by link.

**Options:**

### Option A: Random 11-character base64url identifier with a unique index
- 8 bytes from `crypto.randomBytes`, encoded in base64url. The unique index in the database guarantees no conflict, and a collision generates another identifier.
- **Pros:** Short, same length as YouTube's. 64 random bits: not guessable in practice. No dependency. Uniqueness is guaranteed by the database, not by probability.
- **Cons:** One more column and index besides the primary key.

### Option B: The UUID primary key in the URL
- **Pros:** Nothing to generate.
- **Cons:** 36 characters: not short. Exposes the internal key.

### Option C: Encoded sequential number (Sqids/Hashids)
- **Pros:** Short, with no collision.
- **Cons:** Reversible encoding: whoever decodes it knows the order and the number of videos, and can go through them. Needs a library and a sequential column that does not exist.

### Option D: `nanoid`
- **Pros:** Widely used, with a configurable alphabet.
- **Cons:** The current major does not support the Node version of the project image (25). It does the same as Option A with one more dependency.

**Recommendation:** **Option A (11 random characters, unique index)** — Short, not guessable and with the conflict solved by the database, without a new dependency. It follows the pattern of the channel nickname, which also retries on a unique violation.

**Decision:** A (Random 11-character base64url identifier with a unique index) — column `slug`, used in every video route. Up to 5 attempts in case of collision.

---

## TD-07: Streaming and Download Delivery

**Scope:** Backend

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** The player needs to start before the whole file arrives and to seek, which HTTP solves with `Range` requests and `206 Partial Content` answers. The bucket is private (TD-03), and the architecture says that the frontend streams from storage.

**Options:**

### Option A: Stable API route that redirects to a signed storage URL
- `GET /videos/:slug/stream` answers `302` to a signed `GET` URL. Storage answers the ranges with `206`. `GET /videos/:slug/download` does the same with `Content-Disposition: attachment`.
- **Pros:** No video byte passes through the API. The route is stable and works directly in `<video src>`. The API decides who can watch before signing. Storage already implements ranges.
- **Cons:** The signed URL works for whoever has it until it expires. The expiration has to be longer than the playback.

### Option B: API as a proxy, forwarding `Range` to storage
- **Pros:** Access is checked on each request, and storage is never exposed.
- **Cons:** All the playback traffic passes through the API, the same problem that TD-02 avoids in the upload. Contradicts the architecture.

### Option C: HLS/DASH segments with several qualities
- **Pros:** Quality adapts to the connection.
- **Cons:** Requires transcoding each video, which is not in the Phase 03 scope and costs much more CPU and storage.

**Recommendation:** **Option A (redirect to a signed URL)** — It gives streaming with ranges and download without putting the traffic on the API, as in the architecture. The signed URL is valid for 6 hours, so a long video can be watched and sought without a new redirect.

**Decision:** A (Redirect to a signed storage URL) — the signed URL expires in 6 hours.
**Libraries:** `@aws-sdk/client-s3@^3.1191.0`, `@aws-sdk/s3-request-presigner@^3.1191.0`

**Note:** Until Fase 04 brings visibility and publication, anyone with the link can watch and download a video in status `ready`, as with an unlisted video. A video in any other status answers 404 on the public routes, and only its owner follows the status. No endpoint lists videos.

---

## TD-08: Status Lifecycle, Failure Handling and Recovery

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The video goes through draft, processing and ready or error. The steps involve three systems (PostgreSQL, storage and Redis) with no common transaction, so the API or the worker can stop between any two of them. Queue delivery is at least once: the same job may run twice.

**Options:**

### Option A: Status column, repeatable steps and re-enqueue on worker start
- The status changes with conditional updates (`WHERE status = …`). Completing the upload can be called again after a failure: each step checks what is already done. The job uses a `jobId` derived from the video, so enqueueing twice creates only one job. On start, the worker enqueues again the videos still in `processing`. A transient failure is retried three times with backoff; a file that is not a valid video goes straight to `error`, with the reason recorded.
- **Pros:** No new table. Covers the crash between the database and the queue, and the loss of Redis data. Running the job twice gives the same result, because the storage keys are fixed.
- **Cons:** After a failure to enqueue, the recovery depends on the client calling complete again or on the worker restarting.

### Option B: Transactional outbox
- The job intent is written to a table in the same transaction as the status, and a publisher sends it to the queue.
- **Pros:** The intent to enqueue is never lost, and the recovery is automatic.
- **Cons:** One more table and one more continuous process for a single event type. The job still has to be repeatable.

### Option C: Storage event triggers the processing
- MinIO/S3 publishes an event when the object is created.
- **Pros:** The client does not need to call complete for the processing to start.
- **Cons:** The client still has to complete the multipart upload. The notification setup differs between MinIO (Redis, AMQP) and AWS (SQS, SNS, Lambda), which couples the code to the provider.

**Recommendation:** **Option A (status column with repeatable steps)** — The `processing` status in the database already records the intent to process, so it plays the role of an outbox without another table. The statuses are `draft` → `processing` → `ready` or `error`.

**Decision:** A (Status column, repeatable steps and re-enqueue on worker start) — 3 attempts with exponential backoff starting at 5 seconds.

**Note:** The title is optional when the upload starts. Without it, the title is the file name without the extension, so the draft is always created automatically.

**Note:** The video belongs to the channel of the authenticated user. `ChannelsService` gets `findByUserId`, because `ChannelsModule` owns the `Channel` entity.

---

## Decisions Summary

| ID | Decision | Recommendation | Choice |
|----|----------|---------------|--------|
| TD-01 | Message Queue Technology | BullMQ on Redis | A (BullMQ on Redis) |
| TD-02 | Upload Strategy for Files up to 10GB | S3 multipart with presigned part URLs | A (S3 multipart with presigned part URLs) |
| TD-03 | Object Storage Organization and Access | One private bucket, AWS SDK v3, two endpoints | A (One private bucket, AWS SDK v3, two endpoints) |
| TD-04 | Video Worker Runtime | Separate container, same codebase | A (Separate container, same codebase, its own entry point) |
| TD-05 | FFmpeg and ffprobe Invocation | `execFile` with a signed URL | A (`execFile` with a signed URL) |
| TD-06 | Unique Video URL | Random 11-character base64url identifier | A (Random 11-character base64url identifier with a unique index) |
| TD-07 | Streaming and Download Delivery | Redirect to a signed storage URL | A (Redirect to a signed storage URL) |
| TD-08 | Status Lifecycle, Failure Handling and Recovery | Status column with repeatable steps | A (Status column, repeatable steps and re-enqueue on worker start) |
