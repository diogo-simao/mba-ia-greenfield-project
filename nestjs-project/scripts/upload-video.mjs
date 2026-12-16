#!/usr/bin/env node
// Uploads a video as a client of the API would: asks for signed URLs and sends
// each part straight to storage, reading the file from disk as a stream.
//
//   EMAIL=... PASSWORD=... node scripts/upload-video.mjs <file> [slug]
//
// With [slug], resumes an upload that was interrupted: only the missing parts
// are sent. API_URL defaults to http://localhost:3000.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { basename, extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const CONCURRENCY = 4;
const BATCH_SIZE = 20;
const MAX_ATTEMPTS = 5;
const CONTENT_TYPES = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.ogv': 'video/ogg',
};

let tokens;

async function call(method, path, body, retryAuth = true) {
  const response = await fetch(API_URL + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(tokens && { Authorization: `Bearer ${tokens.access_token}` }),
    },
    body: body && JSON.stringify(body),
  });
  // The access token is shorter than a large upload.
  if (response.status === 401 && tokens && retryAuth) {
    const { refresh_token } = tokens;
    tokens = undefined;
    tokens = await call('POST', '/auth/refresh', { refresh_token });
    return call(method, path, body, false);
  }
  const data = await response.json();
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  }
  return data;
}

async function putPart(file, partSize, { part_number, size, url }) {
  const start = (part_number - 1) * partSize;
  const client = url.startsWith('https:') ? https : http;
  const request = client.request(url, {
    method: 'PUT',
    headers: { 'Content-Length': size },
  });
  const answered = new Promise((resolve, reject) => {
    request.on('error', reject).on('response', (response) => {
      response.resume();
      if (response.statusCode === 200) resolve();
      else reject(new Error(`storage answered ${response.statusCode}`));
    });
  });
  await Promise.all([
    answered,
    pipeline(createReadStream(file, { start, end: start + size - 1 }), request),
  ]);
}

async function sendWithRetry(file, partSize, part) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await putPart(file, partSize, part);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      console.log(`part ${part.part_number}: ${error.message}, trying again`);
      await sleep(1000 * 2 ** attempt);
    }
  }
}

async function main() {
  const [file, resumedSlug] = process.argv.slice(2);
  if (!file) throw new Error('Usage: upload-video.mjs <file> [slug]');
  const { EMAIL: email, PASSWORD: password } = process.env;
  tokens = await call('POST', '/auth/login', { email, password });

  let slug = resumedSlug;
  if (!slug) {
    ({ slug } = await call('POST', '/videos', {
      file_name: basename(file),
      file_size: (await stat(file)).size,
      content_type: CONTENT_TYPES[extname(file).toLowerCase()],
    }));
  }
  console.log(`slug: ${slug}`);

  const upload = await call('GET', `/videos/${slug}/upload`);
  const sent = new Set(upload.uploaded_parts);
  const missing = Array.from({ length: upload.part_count }, (_, i) => i + 1)
    .filter((partNumber) => !sent.has(partNumber));
  console.log(`parts: ${upload.part_count} total, ${missing.length} to send`);

  const startedAt = Date.now();
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    const { parts } = await call('POST', `/videos/${slug}/upload/part-urls`, {
      part_numbers: missing.slice(i, i + BATCH_SIZE),
    });
    const queue = [...parts];
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (let part = queue.shift(); part; part = queue.shift()) {
          await sendWithRetry(file, upload.part_size, part);
        }
      }),
    );
    console.log(`sent ${Math.min(i + BATCH_SIZE, missing.length)}/${missing.length}`);
  }
  console.log(`upload: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);

  await call('POST', `/videos/${slug}/upload/complete`);
  let video;
  do {
    await sleep(1000);
    video = await call('GET', `/videos/${slug}/status`);
  } while (video.status === 'processing');
  console.log(`total: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  console.log(video);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
