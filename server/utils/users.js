const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const VALID_ROLES = ['admin', 'member'];
const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;
const BCRYPT_ROUNDS = 10;

function readUsersStore(usersFile) {
  if (!fs.existsSync(usersFile)) {
    return { users: [] };
  }
  const raw = fs.readFileSync(usersFile, 'utf8');
  if (!raw.trim()) {
    return { users: [] };
  }
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.users)) {
    return { users: [] };
  }
  return parsed;
}

function writeUsersStore(usersFile, store) {
  const dir = path.dirname(usersFile);
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = `${usersFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmpFile, usersFile);
}

function findUser(usersFile, username) {
  const store = readUsersStore(usersFile);
  return store.users.find((u) => u.username === username) || null;
}

async function verifyPassword(user, password) {
  if (!user || !user.passwordHash || typeof password !== 'string') {
    return false;
  }
  return bcrypt.compare(password, user.passwordHash);
}

async function upsertUser(usersFile, { username, role, password }) {
  if (!USERNAME_RE.test(username)) {
    throw new Error('Username must be 2-32 chars (letters, numbers, ., _, -)');
  }
  if (!VALID_ROLES.includes(role)) {
    throw new Error(`Role must be one of: ${VALID_ROLES.join(', ')}`);
  }
  if (typeof password !== 'string' || password.length < 6) {
    throw new Error('Password must be at least 6 characters');
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const store = readUsersStore(usersFile);
  const now = new Date().toISOString();
  const existingIdx = store.users.findIndex((u) => u.username === username);

  if (existingIdx >= 0) {
    store.users[existingIdx] = {
      ...store.users[existingIdx],
      role,
      passwordHash,
      updatedAt: now,
    };
  } else {
    store.users.push({
      username,
      role,
      passwordHash,
      createdAt: now,
      updatedAt: now,
    });
  }

  writeUsersStore(usersFile, store);
  return { username, role, updated: existingIdx >= 0 };
}

function countUsers(usersFile) {
  return readUsersStore(usersFile).users.length;
}

module.exports = {
  VALID_ROLES,
  USERNAME_RE,
  readUsersStore,
  findUser,
  verifyPassword,
  upsertUser,
  countUsers,
};
