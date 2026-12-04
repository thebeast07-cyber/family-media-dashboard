const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { findUser, verifyPassword } = require('../utils/users');
const {
  signSessionToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
} = require('../middleware/auth');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5, // 5 failed attempts per minute per IP
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait a minute before trying again.' },
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

router.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    await sleep(450);
    return res.status(400).json({ error: 'Username and password are required' });
  }

  const user = findUser(config.usersFile, username.trim());
  const ok = await verifyPassword(user, password);

  if (!ok) {
    await sleep(550);
    return res.status(401).json({ error: 'Invalid username or password' });
  }

  const token = signSessionToken(user);
  setSessionCookie(res, token);

  return res.json({
    user: {
      username: user.username,
      role: user.role,
    },
  });
});

router.post('/logout', requireAuth, (req, res) => {
  clearSessionCookie(res);
  return res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({ user: req.user });
});

module.exports = router;
