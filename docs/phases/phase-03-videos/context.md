---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-16T10:51:16-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-16T12:32:03-03:00"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-12-16T10:51:16-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-12-16T10:51:16-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-16T10:51:16-03:00"
  docs/phases/phase-01-configuracao-base/phase-01-configuracao-base.md: "2026-12-16T10:51:16-03:00"
  docs/phases/phase-02-auth/phase-02-auth.md: "2026-12-16T10:51:16-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities**

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** edição do vídeo, categorias, visibilidade (público ou unlisted) e publicação (Fase 04); página de visualização, player e contagem de visualizações (Fase 05); transcodificação em várias qualidades.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — nenhum item da Fase 03 descreve tela; o player e o botão de download são da Fase 05.

**Sequencing notes:** Depends on Fase 01 — Configuração Base do Projeto and Fase 02 — Cadastro, Login e Gerenciamento de Conta.

**Neighbors (for boundary detection only):** Fase 02 (prior), Fase 04 — Gerenciamento de Vídeos e Canal (next).

**Points of attention (from `docs/project-plan.md`):**

- **Upload de arquivos grandes:** o upload de até 10GB precisa ser feito de forma que não trave o sistema e permita retomar em caso de falha de conexão.
- **Processamento de vídeos:** a extração de informações do vídeo é pesada e deve acontecer em segundo plano, sem bloquear o usuário.
- **URLs únicas:** cada vídeo precisa de uma URL curta e única que nunca conflite com outro vídeo.
- **Armazenamento:** vídeos grandes consomem muito espaço. É importante planejar o crescimento e os custos de armazenamento desde o início.
- **Streaming:** o vídeo deve começar a ser reproduzido sem que o usuário precise baixar o arquivo inteiro.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Message Queue Technology | decided | A (BullMQ on Redis) | @nestjs/bullmq@^11.0.5, bullmq@^6.7.15, ioredis@^5.11.1 |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Backend | Upload Strategy for Files up to 10GB | decided | A (S3 multipart with presigned part URLs) | @aws-sdk/client-s3@^3.1191.0, @aws-sdk/s3-request-presigner@^3.1191.0 |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend | Object Storage Organization and Access | decided | A (One private bucket, AWS SDK v3, two endpoints) | @aws-sdk/client-s3@^3.1191.0, @aws-sdk/s3-request-presigner@^3.1191.0 |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend | Video Worker Runtime | decided | A (Separate container, same codebase, its own entry point) | — |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | FFmpeg and ffprobe Invocation | decided | A (`execFile` with a signed URL) | — |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Unique Video URL | decided | A (Random 11-character base64url identifier with a unique index) | — |
| phase-03-videos/TD-07 | technical-decisions-phase-03-videos.md | Backend | Streaming and Download Delivery | decided | A (Redirect to a signed storage URL) | @aws-sdk/client-s3@^3.1191.0, @aws-sdk/s3-request-presigner@^3.1191.0 |
| phase-03-videos/TD-08 | technical-decisions-phase-03-videos.md | Backend | Status Lifecycle, Failure Handling and Recovery | decided | A (Status column, repeatable steps and re-enqueue on worker start) | — |

_Source files:_

- `docs/decisions/technical-decisions-phase-03-videos.md`

## Capability Coverage

| Capability | Covered by |
|------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-08 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-08 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-05 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-06 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-07 |
| Download do vídeo pelo usuário | phase-03-videos/TD-07 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ on Redis — It is the only option with an official NestJS integration and everything this job needs (backoff, lock renewal for long jobs, deduplication, recovery of stalled jobs) without extra assembly, and it fills the queue container that the architecture diagram left open. The lack of a shared transaction is real and is addressed in TD-08.

**Decision:** A (BullMQ on Redis) — the API and the worker share the queue `video-processing`. The Compose service is `redis`, with AOF persistence and `noeviction`.

**Note:** `ioredis` stays in the 5.x line: the latest major is 6, which BullMQ accepts, but `typeorm@0.3` declares `ioredis@^5.0.4` as an optional peer dependency and npm refuses to install both.

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.15`, `ioredis@^5.11.1`

### phase-03-videos/TD-02

**Recommendation:** multipart with presigned part URLs — It is the only option that supports 10GB, resumes after a failure and keeps the bytes out of the API. The part size is fixed by the server at 64 MiB: 10 GiB becomes 160 parts, far from the 10,000 limit, and a failure resends at most 64 MiB. The client does not report ETags: the API reads the parts from storage with `ListParts`, so it checks the real size instead of trusting the client.

**Decision:** A (S3 multipart with presigned part URLs) — the limit is 10 GiB (10,737,418,240 bytes), parts have 64 MiB, and the part URLs expire in 1 hour. The client asks for the URLs in batches of up to 50.

**Note:** The video endpoints override the inherited global limit of 10 requests per minute with 300 per minute per IP (`@Throttle`), because the upload asks for URLs in batches and a player opens thumbnails and streams. The auth endpoints keep their limit.

**Libraries:** `@aws-sdk/client-s3@^3.1191.0`, `@aws-sdk/s3-request-presigner@^3.1191.0`

### phase-03-videos/TD-03

**Recommendation:** one private bucket, AWS SDK v3, two endpoints — It keeps every file private until Phase 04 defines visibility, and it does not tie the code to MinIO. For the local container, use `pgsty/minio`, the community fork of MinIO, with a fixed release tag: it is S3-compatible, has versioned images and includes the `mc` client used in the health check and in the bucket creation. The image is only a development dependency, so replacing it does not touch the code.

**Decision:** A (One private bucket, AWS SDK v3, two endpoints) — bucket `streamtube-media`, keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`. The bucket is created by a one-shot Compose service, not by the application.

**Note:** Abandoned multipart uploads expire in storage after 7 days. In the local container this is the MinIO setting `MINIO_API_STALE_UPLOADS_EXPIRY`; on AWS S3 it is the lifecycle rule `AbortIncompleteMultipartUpload`.

**Libraries:** `@aws-sdk/client-s3@^3.1191.0`, `@aws-sdk/s3-request-presigner@^3.1191.0`

### phase-03-videos/TD-04

**Recommendation:** separate container, same codebase — It follows the architecture, isolates the heavy work and avoids duplicating the entity and the configuration.

**Decision:** A (Separate container, same codebase, its own entry point) — Compose service `video-worker`, entry point `src/worker.ts`, one job at a time per container.

**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** `execFile` with a signed URL — The cost of the job stops depending on the size of the file, and it needs no library. FFmpeg comes from the Debian package of the base image.

**Decision:** A (`execFile` with a signed URL) — metadata: width, height, video codec, audio codec, container, bit rate and frame rate. The thumbnail is a JPEG up to 1280 pixels wide, from the frame at 10% of the duration.

**Note:** Accepted types are MP4, QuickTime, Matroska, WebM, AVI, MPEG and Ogg. Any other type is refused when the upload starts, and the same containers are the only ones FFmpeg may open.

**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** 11 random characters, unique index — Short, not guessable and with the conflict solved by the database, without a new dependency. It follows the pattern of the channel nickname, which also retries on a unique violation.

**Decision:** A (Random 11-character base64url identifier with a unique index) — column `slug`, used in every video route. Up to 5 attempts in case of collision.

**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** redirect to a signed URL — It gives streaming with ranges and download without putting the traffic on the API, as in the architecture. The signed URL is valid for 6 hours, so a long video can be watched and sought without a new redirect.

**Decision:** A (Redirect to a signed storage URL) — the signed URL expires in 6 hours.

**Note:** Until Fase 04 brings visibility and publication, anyone with the link can watch and download a video in status `ready`, as with an unlisted video. A video in any other status answers 404 on the public routes, and only its owner follows the status. No endpoint lists videos.

**Libraries:** `@aws-sdk/client-s3@^3.1191.0`, `@aws-sdk/s3-request-presigner@^3.1191.0`

### phase-03-videos/TD-08

**Recommendation:** status column with repeatable steps — The `processing` status in the database already records the intent to process, so it plays the role of an outbox without another table. The statuses are `draft` → `processing` → `ready` or `error`.

**Decision:** A (Status column, repeatable steps and re-enqueue on worker start) — 3 attempts with exponential backoff starting at 5 seconds.

**Note:** The title is optional when the upload starts. Without it, the title is the file name without the extension, so the draft is always created automatically.

**Note:** The video belongs to the channel of the authenticated user. `ChannelsService` gets `findByUserId`, because `ChannelsModule` owns the `Channel` entity.

**Libraries:** —

## Inherited Decisions Detail

_Only prior decisions that apply to `nestjs-project/`; the `phase-02-auth-frontend` slice concerns `next-frontend/` alone._

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, zero custom wiring, native string-to-number coercion.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — Clear file boundaries per domain, typed injection via `ConfigType<typeof xxxConfig>`, natural scalability. The `registerAs()` factory is dual-purpose: DI token + plain importable function.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — `data-source.ts` imports the factory, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_
- Global `ValidationPipe` with `whitelist`, `forbidNonWhitelisted` and `transform`; DTOs use class-validator. E2E tests reproduce the pipes and filters of `main.ts`. _(from phase 02)_
- Services throw `DomainException` subclasses from `src/common/exceptions/domain.exception.ts`; the global filter answers `{ statusCode, error, message }`. _(from phase 02)_
- `JwtAuthGuard` is global: every endpoint requires a token unless marked `@Public()`; the user comes from `@CurrentUser()`. _(from phase 02)_
- `ThrottlerGuard` is global with 10 requests per minute per IP on every endpoint. _(from phase 02)_
- Entities use explicit table names, uuid primary keys and snake_case columns; migrations are generated by the TypeORM CLI and reviewed, never written by hand. _(from phase 02)_
- The module that owns an entity registers it with `TypeOrmModule.forFeature`; a module never creates an entity of another domain. _(from phase 02)_
- Integration tests use the real services of Docker Compose and run with `--runInBand`. _(from phase 02)_
- Controllers carry OpenAPI decorators for every status and `openapi.json` is exported again when the contract changes. _(from `technical-decisions-openapi-docs-nestjs.md` TD-01 and TD-02)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|------------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

| Capability | Status | Rationale | TD refs |
|------------|--------|-----------|---------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-03 |
| Serviço de processamento em segundo plano (filas) | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-01 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-08 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-04, TD-05, TD-08 |
| Geração automática de thumbnail a partir de um frame do vídeo | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-05 |
| URL única por vídeo, sem conflito com outros vídeos | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-06 |
| Reprodução via streaming (sem necessidade de download completo) | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-07 |
| Download do vídeo pelo usuário | non-ui | Backend capability; the screens that use it belong to Fase 04 and Fase 05. | TD-07 |

## Testing Requirements

Refer to the `testing-guide-nestjs-project` Skill for layer requirements per artifact type in `nestjs-project/`. PostgreSQL, the queue and the object storage are real services of Docker Compose in integration and E2E tests; the binaries `ffprobe` and `ffmpeg` run for real against small generated videos. Specific results by SI are recorded in `progress.md`.

_Divergence from the testing guide:_ its `references/external-systems.md` suggests a local-filesystem storage adapter in tests. This phase tests against the S3-compatible container, because presigned URLs, multipart upload and range requests do not exist in a filesystem adapter.
