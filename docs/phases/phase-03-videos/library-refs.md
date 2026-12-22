---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-12-16T12:05:45-03:00"
  bullmq:
    version: "^6.7.15"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-16T12:05:45-03:00"
  ioredis:
    version: "^5.11.1"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-16T12:05:45-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1191.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-16T12:05:45-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1191.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-16T12:05:45-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-16T12:05:45-03:00"
---

# phase-03-videos — Library References

## @nestjs/bullmq

**Version:** `^11.0.5` — the 11.x line accepts NestJS 10 and 11 and BullMQ 3 to 6. The 12.x line also accepts NestJS 11, but 11.x matches the major used in the project.
**Decided in:** phase-03-videos/TD-01
**Context7 ID:** `/nestjs/docs.nestjs.com`

```typescript
BullModule.registerQueue({ name: 'audio' });

constructor(@InjectQueue('audio') private audioQueue: Queue) {}

@Processor('audio')
export class AudioConsumer extends WorkerHost {
  async process(job: Job<any, any, string>): Promise<any> {}

  @OnWorkerEvent('active')
  onActive(job: Job) {}
}
```

- `@Processor()` takes the queue name; the class extends `WorkerHost` and implements `process`.
- Worker events are methods with `@OnWorkerEvent(event)` in the same class.
- A worker without HTTP starts with `NestFactory.createApplicationContext(Module)`, and `app.enableShutdownHooks()` makes it close on `SIGTERM`.

## bullmq

**Version:** `^6.7.15`
**Decided in:** phase-03-videos/TD-01, phase-03-videos/TD-08
**Context7 ID:** `/taskforcesh/bullmq`

- `jobId`: "If you attempt to add a job with an id that already exists, it will not be added." Enqueueing the same video twice creates one job.
- `attempts` is the total number of tries; `backoff: { type: 'exponential', delay }` spaces them.
- Throwing `UnrecoverableError` moves the job to failed without another attempt.
- `removeOnComplete` and `removeOnFail` free the `jobId`, so the same video can be enqueued again later.
- `Job.moveToFailed` sets `finishedOn` only when there is no retry left. The `failed` event is emitted on every failed attempt, so `finishedOn` tells the last one.
- Delivery is at least once: a job whose worker dies is returned to the queue by the stalled checker. The handler has to be repeatable.

## ioredis

**Version:** `^5.11.1`
**Decided in:** phase-03-videos/TD-01
**Context7 ID:** `/taskforcesh/bullmq` (peer dependency of `bullmq`)

- Since BullMQ 6, `ioredis` is an optional peer dependency (`>=5.0.0`) and is no longer installed with `bullmq`: it must be in `package.json`.
- `typeorm@0.3` accepts only `ioredis@^5.0.4`, so the 5.x line is the one that satisfies both.

## @aws-sdk/client-s3

**Version:** `^3.1191.0` (Node.js >= 20)
**Decided in:** phase-03-videos/TD-02, phase-03-videos/TD-03, phase-03-videos/TD-07
**Context7 ID:** `/aws/aws-sdk-js-v3`

- Multipart: `CreateMultipartUploadCommand` → `UploadPartCommand` per part → `CompleteMultipartUploadCommand` with `{ PartNumber, ETag }` in order. `ListPartsCommand` returns the number, size and ETag of the parts already received, in pages (`IsTruncated`, `NextPartNumberMarker`).
- `paginateListParts` is not usable with the local container: it only stops when there is no next marker, and MinIO sends one even in the last page. Found while running the tests of SI-03.2; the code follows `IsTruncated` instead.
- `requestChecksumCalculation: 'WHEN_REQUIRED'`: without an algorithm chosen by the caller, no checksum is calculated nor signed into the presigned URL. With the default (`WHEN_SUPPORTED`), the URL would demand a checksum from the client.
- `forcePathStyle: true` is needed for endpoints without one subdomain per bucket, as in the local container.

## @aws-sdk/s3-request-presigner

**Version:** `^3.1191.0`
**Decided in:** phase-03-videos/TD-02, phase-03-videos/TD-03, phase-03-videos/TD-07
**Context7 ID:** `/aws/aws-sdk-js-v3`

```typescript
const url = await getSignedUrl(client, command, { expiresIn: 3600 });
```

- `expiresIn` is 900 seconds when omitted.
- The presigner leaves `content-type` out of the signature and signs the body as `UNSIGNED-PAYLOAD`.
- The signature covers the host, so the client used for signing has to be configured with the endpoint that the caller will use.
