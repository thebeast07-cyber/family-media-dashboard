const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function freshServerModules() {
  for (const key of Object.keys(require.cache)) {
    if (key.includes(`${path.sep}server${path.sep}`) && !key.includes('node_modules')) {
      delete require.cache[key];
    }
  }
}

async function createEnv() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'omah-trash-test-'));
  const mediaRoot = path.join(base, 'media');
  const usersFile = path.join(base, 'users.json');

  fs.mkdirSync(path.join(mediaRoot, 'Pictures', 'Liburan'), { recursive: true });
  fs.mkdirSync(path.join(mediaRoot, 'Documents'), { recursive: true });
  fs.writeFileSync(path.join(mediaRoot, 'Pictures', 'a.jpg'), 'aaa');
  fs.writeFileSync(path.join(mediaRoot, 'Pictures', 'b.jpg'), 'bbbb');
  fs.writeFileSync(path.join(mediaRoot, 'Pictures', 'Liburan', 'c.jpg'), 'cc');
  fs.writeFileSync(path.join(mediaRoot, 'Documents', 'surat.pdf'), '%PDF-1.4 test');
  fs.writeFileSync(path.join(mediaRoot, 'Documents', 'catatan.txt'), 'halo');
  fs.writeFileSync(path.join(mediaRoot, 'Documents', 'laporan.docx'), 'docx-bytes');
  fs.writeFileSync(path.join(mediaRoot, 'Documents', 'halaman.html'), '<script>alert(1)</script>');
  fs.writeFileSync(path.join(mediaRoot, 'Documents', 'aneh.xyz'), 'xyz');

  process.env.HOST = '127.0.0.1';
  process.env.PORT = '0';
  process.env.MEDIA_ROOT = mediaRoot;
  process.env.ALLOWED_DIRS = 'Pictures,Documents';
  process.env.CACHE_DIR = path.join(base, 'cache');
  process.env.USERS_FILE = usersFile;
  process.env.SESSION_SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
  process.env.MIN_FREE_SPACE_GB = '0';
  delete process.env.TRASH_DIR;

  freshServerModules();
  const { upsertUser } = require('../utils/users');
  await upsertUser(usersFile, { username: 'admin1', role: 'admin', password: 'password123' });
  await upsertUser(usersFile, { username: 'member1', role: 'member', password: 'password123' });

  const { createApp } = require('../index');
  const server = await new Promise((resolve) => {
    const srv = createApp().listen(0, '127.0.0.1', () => resolve(srv));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function login(username) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'password123' }),
    });
    assert.equal(res.status, 200);
    return (res.headers.get('set-cookie') || '').split(';')[0];
  }

  const admin = await login('admin1');
  const member = await login('member1');

  async function api(cookie, method, url, body) {
    const res = await fetch(`${baseUrl}${url}`, {
      method,
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try {
      json = await res.clone().json();
    } catch {
      // not json
    }
    return { res, json };
  }

  return {
    base,
    mediaRoot,
    admin,
    member,
    baseUrl,
    api,
    cleanup: () =>
      new Promise((resolve) => {
        server.close(() => {
          fs.rmSync(base, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

test('browse lists documents and other files, filter=document works', async () => {
  const env = await createEnv();
  try {
    const all = await env.api(env.member, 'GET', '/api/browse?path=Documents&limit=100');
    assert.equal(all.res.status, 200);
    const byName = Object.fromEntries(all.json.items.map((i) => [i.name, i.kind]));
    assert.equal(byName['surat.pdf'], 'document');
    assert.equal(byName['catatan.txt'], 'document');
    assert.equal(byName['laporan.docx'], 'document');
    assert.equal(byName['aneh.xyz'], 'other');

    const docs = await env.api(env.member, 'GET', '/api/browse?path=Documents&type=document&limit=100');
    assert.equal(docs.json.items.length, 5);

    const imgs = await env.api(env.member, 'GET', '/api/browse?path=Documents&type=image&limit=100');
    assert.equal(imgs.json.items.length, 0);
  } finally {
    await env.cleanup();
  }
});

test('files that could run scripts in the browser are always served as attachment', async () => {
  const env = await createEnv();
  try {
    const html = await fetch(`${env.baseUrl}/api/file?path=Documents/halaman.html`, {
      headers: { Cookie: env.member },
    });
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-disposition'), /^attachment/);

    const pdf = await fetch(`${env.baseUrl}/api/file?path=Documents/surat.pdf`, {
      headers: { Cookie: env.member },
    });
    assert.match(pdf.headers.get('content-disposition'), /^inline/);
  } finally {
    await env.cleanup();
  }
});

test('delete moves files to trash with per-file results; member is forbidden', async () => {
  const env = await createEnv();
  try {
    const memberTry = await env.api(env.member, 'DELETE', '/api/file', { paths: ['Pictures/a.jpg'] });
    assert.equal(memberTry.res.status, 403);
    assert.equal(fs.existsSync(path.join(env.mediaRoot, 'Pictures', 'a.jpg')), true);

    const del = await env.api(env.admin, 'DELETE', '/api/file', {
      paths: ['Pictures/a.jpg', 'Pictures/Liburan/c.jpg', 'Pictures/tidak-ada.jpg', '../etc/passwd', 'Pictures'],
    });
    assert.equal(del.res.status, 200);
    assert.deepEqual(del.json.deleted.sort(), ['Pictures/Liburan/c.jpg', 'Pictures/a.jpg']);
    assert.equal(del.json.failed.length, 3);
    assert.equal(del.json.trashed.length, 2);
    assert.ok(del.json.trashed.every((t) => typeof t.id === 'string' && t.id.length > 8));
    assert.equal(fs.existsSync(path.join(env.mediaRoot, 'Pictures', 'a.jpg')), false);
    assert.equal(fs.existsSync(path.join(env.mediaRoot, 'Pictures', 'b.jpg')), true);

    // Trash is not reachable through browse
    const rootBrowse = await env.api(env.admin, 'GET', '/api/browse?path=');
    assert.equal(rootBrowse.json.folders.some((f) => f.name.startsWith('.')), false);
    const sneaky = await env.api(env.admin, 'GET', '/api/browse?path=.omah-trash');
    assert.notEqual(sneaky.res.status, 200);

    const trash = await env.api(env.admin, 'GET', '/api/trash');
    assert.equal(trash.res.status, 200);
    assert.equal(trash.json.items.length, 2);
    assert.equal(trash.json.retentionDays, 30);
    assert.equal(trash.json.totalBytes, 5);

    const memberTrash = await env.api(env.member, 'GET', '/api/trash');
    assert.equal(memberTrash.res.status, 403);
  } finally {
    await env.cleanup();
  }
});

test('restore puts files back, never overwrites, recreates missing folders', async () => {
  const env = await createEnv();
  try {
    await env.api(env.admin, 'DELETE', '/api/file', {
      paths: ['Pictures/a.jpg', 'Pictures/Liburan/c.jpg'],
    });

    // Name clash for a.jpg, and the Liburan folder disappears
    fs.writeFileSync(path.join(env.mediaRoot, 'Pictures', 'a.jpg'), 'baru');
    fs.rmSync(path.join(env.mediaRoot, 'Pictures', 'Liburan'), { recursive: true, force: true });

    const list = await env.api(env.admin, 'GET', '/api/trash');
    const ids = list.json.items.map((i) => i.id);
    const out = await env.api(env.admin, 'POST', '/api/trash/restore', { ids });
    assert.equal(out.res.status, 200);
    assert.equal(out.json.restored.length, 2);
    assert.equal(out.json.failed.length, 0);

    assert.equal(fs.readFileSync(path.join(env.mediaRoot, 'Pictures', 'a.jpg'), 'utf8'), 'baru');
    assert.equal(fs.readFileSync(path.join(env.mediaRoot, 'Pictures', 'a (1).jpg'), 'utf8'), 'aaa');
    assert.equal(fs.readFileSync(path.join(env.mediaRoot, 'Pictures', 'Liburan', 'c.jpg'), 'utf8'), 'cc');

    const after = await env.api(env.admin, 'GET', '/api/trash');
    assert.equal(after.json.items.length, 0);
  } finally {
    await env.cleanup();
  }
});

test('purge, empty, and invalid trash ids', async () => {
  const env = await createEnv();
  try {
    await env.api(env.admin, 'DELETE', '/api/file', {
      paths: ['Pictures/a.jpg', 'Pictures/b.jpg', 'Documents/surat.pdf'],
    });
    const list = await env.api(env.admin, 'GET', '/api/trash');
    assert.equal(list.json.items.length, 3);

    const one = list.json.items[0].id;
    const purge = await env.api(env.admin, 'POST', '/api/trash/purge', {
      ids: [one, '../../etc', 'bukan-id'],
    });
    assert.equal(purge.json.purged.length, 1);
    assert.equal(purge.json.failed.length, 2);

    const restoreBad = await env.api(env.admin, 'POST', '/api/trash/restore', { ids: ['../x'] });
    assert.equal(restoreBad.json.restored.length, 0);
    assert.equal(restoreBad.json.failed.length, 1);

    const empty = await env.api(env.admin, 'POST', '/api/trash/empty', {});
    assert.equal(empty.json.purged, 2);
    const after = await env.api(env.admin, 'GET', '/api/trash');
    assert.equal(after.json.items.length, 0);
    assert.deepEqual(fs.readdirSync(path.join(env.mediaRoot, '.omah-trash')), ['.nomedia']);
  } finally {
    await env.cleanup();
  }
});

test('trash store purges entries older than the retention period', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'omah-trash-unit-'));
  try {
    freshServerModules();
    const { createTrashStore } = require('../utils/trash');
    const purged = [];
    const store = createTrashStore({
      trashDir: path.join(base, 'trash'),
      retentionDays: 30,
      onPurge: (meta) => purged.push(meta.name),
    });

    const fileA = path.join(base, 'lama.jpg');
    const fileB = path.join(base, 'baru.jpg');
    fs.writeFileSync(fileA, '1');
    fs.writeFileSync(fileB, '22');
    const a = await store.moveToTrash({ absPath: fileA, relPath: 'Pictures/lama.jpg', size: 1, mtimeMs: 1, deletedBy: 'x' });
    await store.moveToTrash({ absPath: fileB, relPath: 'Pictures/baru.jpg', size: 2, mtimeMs: 2, deletedBy: 'x' });

    // Make "lama.jpg" 31 days old
    const metaFile = path.join(base, 'trash', a.id, 'meta.json');
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    meta.deletedAt = Date.now() - 31 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(metaFile, JSON.stringify(meta));

    const removed = await store.purgeExpired();
    assert.deepEqual(removed, [a.id]);
    assert.deepEqual(purged, ['lama.jpg']);
    const left = await store.list();
    assert.equal(left.length, 1);
    assert.equal(left[0].name, 'baru.jpg');
    assert.ok(left[0].daysLeft >= 29 && left[0].daysLeft <= 30);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
