const jwt = require('jsonwebtoken');
const config = require('../config');
const { findUser } = require('../utils/users');

function signSessionToken(user) {
  return jwt.sign(
    { sub: user.username, role: user.role },
    config.sessionSecret,
    { expiresIn: config.tokenTtlSeconds }
  );
}

function setSessionCookie(res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.cookieSecure,
    maxAge: config.tokenTtlSeconds * 1000,
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.cookieSecure,
    path: '/',
  });
}

function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies[config.cookieName];
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const payload = jwt.verify(token, config.sessionSecret);
    const user = findUser(config.usersFile, payload.sub);
    if (!user) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'Session invalid or user removed' });
    }
    req.user = {
      username: user.username,
      role: user.role,
    };
    return next();
  } catch {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin role required' });
  }
  return next();
}

module.exports = {
  signSessionToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  requireAdmin,
};
