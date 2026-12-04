#!/usr/bin/env node
const readline = require('readline');
const config = require('../config');
const { upsertUser, VALID_ROLES, USERNAME_RE } = require('../utils/users');

function promptHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      rl.question(question, (answer) => {
        rl.close();
        resolve(answer);
      });
      return;
    }

    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') {
        stdin.setRawMode(Boolean(wasRaw));
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value);
      } else if (ch === '\u0003') {
        // Ctrl+C
        stdin.setRawMode(Boolean(wasRaw));
        process.stdout.write('\n');
        process.exit(130);
      } else if (ch === '\u007f' || ch === '\b') {
        if (value.length > 0) {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
        }
      } else {
        value += ch;
        process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const [, , username, role] = process.argv;

  if (!username || !role) {
    console.error('Usage: node scripts/add-user.js <username> <role>');
    console.error(`Roles: ${VALID_ROLES.join(' | ')}`);
    process.exit(1);
  }

  if (!USERNAME_RE.test(username)) {
    console.error('Error: Username must be 2-32 characters (letters, numbers, ., _, -).');
    process.exit(1);
  }

  if (!VALID_ROLES.includes(role)) {
    console.error(`Error: Role must be one of: ${VALID_ROLES.join(', ')}`);
    process.exit(1);
  }

  const password = await promptHidden(`Password for "${username}": `);
  if (!password || password.length < 6) {
    console.error('Error: Password must be at least 6 characters.');
    process.exit(1);
  }

  if (process.stdin.isTTY) {
    const confirm = await promptHidden('Confirm password: ');
    if (password !== confirm) {
      console.error('Error: Passwords do not match.');
      process.exit(1);
    }
  }

  const result = await upsertUser(config.usersFile, { username, role, password });
  console.log(
    result.updated
      ? `Updated user "${result.username}" (role: ${result.role}) in ${config.usersFile}`
      : `Created user "${result.username}" (role: ${result.role}) in ${config.usersFile}`
  );
}

main().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
