const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Jimp } = require('jimp');

async function createIsolatedServerEnv() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fmd-api-test-'));
  const mediaRoot = path.join(base, 'media');
  const cacheDir = path.join(base, 'cache');
  const usersFile = path.join(base, 'users.json');

  fs.mkdirSync(path.join(mediaRoot, 'DCIM', 'Camera'), { recursive: true });
  fs.mkdirSync(path.join(mediaRoot, 'Movies'), { recursive: true });
  fs.mkdirSync(path.join(mediaRoot, 'Pictures'), { recursive: true });
  fs.mkdirSync(path.join(mediaRoot, 'SecretFolder'), { recursive: true });

  // Create real JPEG image
  const img = new Jimp({ width: 400, height: 300, color: 0x0ea5e9ff });
  const jpgBuf = await img.getBuffer('image/jpeg');
  fs.writeFileSync(path.join(mediaRoot, 'DCIM', 'Camera', 'sample.jpg'), jpgBuf);

  // Create sample video bytes for Range request test and MKV placeholder
  const videoBuf = Buffer.alloc(1024);
  for (let i = 0; i < videoBuf.length; i += 1) videoBuf[i] = i % 256;
  fs.writeFileSync(path.join(mediaRoot, 'Movies', 'clip.mp4'), videoBuf);
  fs.writeFileSync(path.join(mediaRoot, 'Movies', 'movie.mkv'), Buffer.from('mkv-bytes'));

  // Set env BEFORE requiring config/index
  process.env.HOST = '127.0.0.1';
  process.env.PORT = '0';
  process.env.MEDIA_ROOT = mediaRoot;
  process.env.ALLOWED_DIRS = 'DCIM,Movies,Pictures';
  process.env.CACHE_DIR = cacheDir;
  process.env.USERS_FILE = usersFile;
  process.env.SESSION_SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
  process.env.MIN_FREE_SPACE_GB = '0';

  // Clear module cache so config picks up fresh env in this test process
  for (const key of Object.keys(require.cache)) {
    if (key.includes(`${path.sep}server${path.sep}`) && !key.includes('node_modules')) {
      delete require.cache[key];
    }
  }

  const { upsertUser } = require('../utils/users');
  await upsertUser(usersFile, { username: 'suami', role: 'admin', password: 'password123' });
  await upsertUser(usersFile, { username: 'istri', role: 'member', password: 'password123' });

  const { createApp } = require('../index');
  const app = createApp();

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    base,
    mediaRoot,
    cacheDir,
    baseUrl,
    videoBuf,
    cleanup: () =>
      new Promise((resolve) => {
        server.close(() => {
          fs.rmSync(base, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

async function loginAs(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie') || '';
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookiePair = setCookie.split(';')[0];
  return cookiePair;
}

test('end-to-end API security, auth, browse, range, thumb, upload, zip, delete, static dist', async () => {
  const env = await createIsolatedServerEnv();
  try {
    // 1. Unauthenticated /api/* must return 401
    for (const endpoint of ['/api/auth/me', '/api/storage', '/api/browse', '/api/file?path=DCIM/Camera/sample.jpg']) {
      const r = await fetch(`${env.baseUrl}${endpoint}`);
      assert.equal(r.status, 401, `Expected 401 for ${endpoint}`);
    }

    // 2. Static frontend & security headers (single port, no CORS)
    const homeRes = await fetch(`${env.baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get('access-control-allow-origin'), null);
    assert.equal(homeRes.headers.get('x-content-type-options'), 'nosniff');

    // 3. Login as admin and member
    const adminCookie = await loginAs(env.baseUrl, 'suami', 'password123');
    const memberCookie = await loginAs(env.baseUrl, 'istri', 'password123');

    // 4. Browse root & subfolders
    const rootRes = await fetch(`${env.baseUrl}/api/browse?path=`, {
      headers: { Cookie: memberCookie },
    });
    assert.equal(rootRes.status, 200);
    const rootData = await rootRes.json();
    const folderNames = rootData.folders.map((f) => f.name);
    assert.deepEqual(folderNames.sort(), ['DCIM', 'Movies', 'Pictures']);
    assert.equal(folderNames.includes('SecretFolder'), false);

    // Path traversal via HTTP API rejected
    const travRes = await fetch(`${env.baseUrl}/api/browse?path=DCIM%2F..%2FSecretFolder`, {
      headers: { Cookie: memberCookie },
    });
    assert.equal(travRes.status, 403);

    // 5. Thumbnail generation (image JPEG + video placeholder SVG when no ffmpeg)
    const thumbImgRes = await fetch(
      `${env.baseUrl}/api/thumb?path=${encodeURIComponent('DCIM/Camera/sample.jpg')}`,
      { headers: { Cookie: memberCookie } }
    );
    assert.equal(thumbImgRes.status, 200);
    assert.equal(thumbImgRes.headers.get('content-type'), 'image/jpeg');
    const thumbBytes = Buffer.from(await thumbImgRes.arrayBuffer());
    assert.equal(thumbBytes[0], 0xff);
    assert.equal(thumbBytes[1], 0xd8); // JPEG SOI marker

    const thumbMkvRes = await fetch(
      `${env.baseUrl}/api/thumb?path=${encodeURIComponent('Movies/movie.mkv')}`,
      { headers: { Cookie: memberCookie } }
    );
    assert.equal(thumbMkvRes.status, 200);
    assert.match(thumbMkvRes.headers.get('content-type') || '', /image\//);

    // 6. HTTP Range request for video streaming + download attachment
    const rangeRes = await fetch(
      `${env.baseUrl}/api/file?path=${encodeURIComponent('Movies/clip.mp4')}`,
      {
        headers: {
          Cookie: memberCookie,
          Range: 'bytes=100-199',
        },
      }
    );
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 100-199/1024');
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    const slice = Buffer.from(await rangeRes.arrayBuffer());
    assert.deepEqual(slice, env.videoBuf.subarray(100, 200));

    const dlRes = await fetch(
      `${env.baseUrl}/api/file?path=${encodeURIComponent('Movies/clip.mp4')}&download=1`,
      { headers: { Cookie: memberCookie } }
    );
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-disposition') || '', /^attachment;/);

    // 7. Upload streaming to Uploads/<username> + collision suffix + dangerous filename rejection
    const form1 = new FormData();
    form1.append('file', new Blob(['hello-photo-1'], { type: 'image/jpeg' }), 'holiday.jpg');
    const up1 = await fetch(`${env.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Cookie: memberCookie },
      body: form1,
    });
    assert.equal(up1.status, 201);
    const up1Data = await up1.json();
    assert.equal(up1Data.uploaded[0].path, 'Uploads/istri/holiday.jpg');

    // Second upload with same filename gets (1) suffix instead of overwriting
    const form2 = new FormData();
    form2.append('file', new Blob(['hello-photo-2'], { type: 'image/jpeg' }), 'holiday.jpg');
    const up2 = await fetch(`${env.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Cookie: memberCookie },
      body: form2,
    });
    assert.equal(up2.status, 201);
    const up2Data = await up2.json();
    assert.equal(up2Data.uploaded[0].path, 'Uploads/istri/holiday (1).jpg');
    assert.equal(
      fs.readFileSync(path.join(env.mediaRoot, 'Uploads', 'istri', 'holiday.jpg'), 'utf8'),
      'hello-photo-1'
    );

    // Dangerous filename rejected
    const badForm = new FormData();
    badForm.append('file', new Blob(['evil'], { type: 'text/plain' }), '../evil.jpg');
    const badUp = await fetch(`${env.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Cookie: memberCookie },
      body: badForm,
    });
    assert.equal(badUp.status, 400);

    // Aborted upload cleans up partial file
    await new Promise((resolve) => {
      const url = new URL(`${env.baseUrl}/api/upload?targetDir=Uploads/istri`);
      const boundary = '----AbortTestBoundary';
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname + url.search,
          method: 'POST',
          headers: {
            Cookie: memberCookie,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
          },
        },
        () => {}
      );
      req.on('error', () => {});
      req.write(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="aborted-partial.jpg"\r\nContent-Type: image/jpeg\r\n\r\nPARTIAL_BYTES`
      );
      const partialFile = path.join(env.mediaRoot, 'Uploads', 'istri', 'aborted-partial.jpg');
      const waitAndDestroy = () => {
        if (fs.existsSync(partialFile)) {
          req.destroy();
          setTimeout(resolve, 300);
        } else {
          setTimeout(waitAndDestroy, 20);
        }
      };
      setTimeout(waitAndDestroy, 20);
    });
    assert.equal(
      fs.existsSync(path.join(env.mediaRoot, 'Uploads', 'istri', 'aborted-partial.jpg')),
      false
    );

    // 8. ZIP streaming download
    const zipRes = await fetch(`${env.baseUrl}/api/download-zip`, {
      method: 'POST',
      headers: {
        Cookie: memberCookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        paths: ['DCIM/Camera/sample.jpg', 'Uploads/istri/holiday.jpg'],
      }),
    });
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf[0], 0x50); // 'P'
    assert.equal(zipBuf[1], 0x4b); // 'K'

    // 9. Delete: member forbidden (403), admin allowed (200)
    const memberDel = await fetch(`${env.baseUrl}/api/file`, {
      method: 'DELETE',
      headers: { Cookie: memberCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'Uploads/istri/holiday (1).jpg' }),
    });
    assert.equal(memberDel.status, 403);

    const adminDel = await fetch(`${env.baseUrl}/api/file`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'Uploads/istri/holiday (1).jpg' }),
    });
    assert.equal(adminDel.status, 200);
    assert.equal(
      fs.existsSync(path.join(env.mediaRoot, 'Uploads', 'istri', 'holiday (1).jpg')),
      false
    );

    // 10. Rate limit on login endpoint (5/min/IP -> 6th returns 429)
    for (let i = 0; i < 5; i += 1) {
      const failRes = await fetch(`${env.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'suami', password: 'wrong' }),
      });
      assert.equal(failRes.status, 401);
    }
    const rateLimitedRes = await fetch(`${env.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'suami', password: 'wrong' }),
    });
    assert.equal(rateLimitedRes.status, 429);
  } finally {
    await env.cleanup();
  }
});

test('upload returns 507 when free disk space is below MIN_FREE_SPACE_GB', async () => {
  const env = await createIsolatedServerEnv();
  try {
    // Re-load app with impossibly high MIN_FREE_SPACE_GB
    process.env.MIN_FREE_SPACE_GB = '999999';
    for (const key of Object.keys(require.cache)) {
      if (key.includes(`${path.sep}server${path.sep}`) && !key.includes('node_modules')) {
        delete require.cache[key];
      }
    }
    const { createApp } = require('../index');
    const app = createApp();
    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = srv.address().port;
    const url = `http://127.0.0.1:${port}`;
    try {
      const cookie = await loginAs(url, 'suami', 'password123');
      const form = new FormData();
      form.append('file', new Blob(['abc'], { type: 'image/jpeg' }), 'blocked.jpg');
      const up = await fetch(`${url}/api/upload`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: form,
      });
      assert.equal(up.status, 507);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  } finally {
    await env.cleanup();
  }
});
