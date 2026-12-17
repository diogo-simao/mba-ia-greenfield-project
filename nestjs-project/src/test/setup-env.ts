// Tests run inside the Compose network: signed URLs must use a host that the
// test process can reach, and the queue must not be shared with `video-worker`.
process.env.S3_PUBLIC_ENDPOINT =
  process.env.S3_ENDPOINT ?? 'http://storage:9000';
process.env.QUEUE_PREFIX = 'streamtube-test';
