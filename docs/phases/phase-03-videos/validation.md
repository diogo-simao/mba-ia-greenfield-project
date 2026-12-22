---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-16T12:58:43-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-16T12:32:03-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: '"10GB" does not say decimal or binary'
    resolved_by: phase-03-videos/TD-02
  - id: AMB-2
    status: resolved
    summary: 'Who can watch a video before visibility exists'
    resolved_by: phase-03-videos/TD-07
  - id: AMB-3
    status: resolved
    summary: 'Source of the title in the automatic draft'
    resolved_by: phase-03-videos/TD-08
  - id: AMB-4
    status: resolved
    summary: 'Which metadata is extracted'
    resolved_by: phase-03-videos/TD-05
  - id: DG-1
    status: resolved
    summary: 'No lookup of the channel by its user'
    resolved_by: phase-03-videos/TD-08
  - id: ICC-1
    status: resolved
    summary: 'Global limit of 10 req/min blocks upload and playback'
    resolved_by: phase-03-videos/TD-02
  - id: OQ-1
    status: resolved
    summary: 'TD-01 pending: Message Queue Technology'
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: 'TD-02 pending: Upload Strategy for Files up to 10GB'
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: 'TD-03 pending: Object Storage Organization and Access'
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: 'TD-04 pending: Video Worker Runtime'
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: 'TD-05 pending: FFmpeg and ffprobe Invocation'
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: 'TD-06 pending: Unique Video URL'
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: 'TD-07 pending: Streaming and Download Delivery'
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: 'TD-08 pending: Status Lifecycle, Failure Handling and Recovery'
    resolved_by: phase-03-videos/TD-08
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **AMB-1** _(resolved_by phase-03-videos/TD-02)_ — "10GB" does not say decimal or binary: fixed as 10 GiB (10,737,418,240 bytes).
- **AMB-2** _(resolved_by phase-03-videos/TD-07)_ — Who can watch a video before visibility exists: any `ready` video opens by its link, and the others answer 404 until Fase 04.
- **AMB-3** _(resolved_by phase-03-videos/TD-08)_ — Source of the title in the automatic draft: title is optional in the request; without it, the file name without extension.
- **AMB-4** _(resolved_by phase-03-videos/TD-05)_ — Which metadata is extracted: dimensions, codecs, container, bit rate and frame rate.
- **DG-1** _(resolved_by phase-03-videos/TD-08)_ — No lookup of the channel by its user: `ChannelsService.findByUserId` added in this phase.
- **ICC-1** _(resolved_by phase-03-videos/TD-02)_ — Global limit of 10 req/min blocks upload and playback: video endpoints get their own limit of 300 requests per minute; auth keeps 10.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 pending: Message Queue Technology.
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 pending: Upload Strategy for Files up to 10GB.
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 pending: Object Storage Organization and Access.
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 pending: Video Worker Runtime.
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 pending: FFmpeg and ffprobe Invocation.
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 pending: Unique Video URL.
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 pending: Streaming and Download Delivery.
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 pending: Status Lifecycle, Failure Handling and Recovery.
