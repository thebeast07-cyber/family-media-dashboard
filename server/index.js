const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { requireAuth } = require('./middleware/auth');
const { countUsers } = require('./utils/users');
const authRoutes = require('./routes/auth');
const mediaRoutes = require('./routes/media');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', false);

  // Security headers (same-origin, no CORS, safe for plain HTTP over Tailscale/localhost)
  app.use(
    helmet({
      hsts: config.cookieSecure ? undefined : false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: null,
        },
      },
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Auth routes: /api/auth/login is public (rate-limited); /me and /logout requireAuth
  app.use('/api/auth', authRoutes);

  // All remaining /api/* routes require authentication
  app.use('/api', requireAuth, mediaRoutes);

  // Unknown API route -> 404 JSON
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Serve built frontend static files (single-process mode)
  if (fs.existsSync(config.staticDistDir)) {
    app.use(
      express.static(config.staticDistDir, {
        index: false,
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          if (path.basename(filePath) === 'index.html' || filePath.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.get('*', (req, res) => {
      const indexPath = path.join(config.staticDistDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache');
        return res.sendFile(indexPath);
      }
      return res.status(404).send('Frontend build not found');
    });
  } else {
    app.get('/', (req, res) => {
      res.status(200).send(
        'Family Media Dashboard API running. Build frontend (npm run build) or run Vite dev server (npm run dev).'
      );
    });
  }

  return app;
}

function startServer() {
  const app = createApp();
  fs.mkdirSync(config.cacheDir, { recursive: true });

  const server = app.listen(config.port, config.host, () => {
    console.log(`Family Media Dashboard listening on http://${config.host}:${config.port}`);
    console.log(`Media root: ${config.mediaRoot}`);
    console.log(`Allowed dirs: ${config.effectiveAllowedDirs.join(', ')}`);
    console.log(`Thumbnail cache: ${config.cacheDir}`);
    console.log(`Trash: ${config.trashDir} (kept ${config.trashRetentionDays} days)`);
    if (fs.existsSync(config.staticDistDir)) {
      console.log(`Serving static frontend from: ${config.staticDistDir}`);
    } else {
      console.log(`Static frontend dist not found at ${config.staticDistDir} (dev API mode)`);
    }
    if (config.sessionSecretEphemeral) {
      console.warn(
        '[WARN] SESSION_SECRET is not configured in .env; using an ephemeral secret (sessions reset on restart).'
      );
    }
    try {
      if (countUsers(config.usersFile) === 0) {
        console.warn(
          '[WARN] No users found in users.json. Add an admin user: node server/scripts/add-user.js <username> admin'
        );
      }
    } catch {
      // ignore
    }
  });

  // Permanently remove trash entries older than the retention period (best effort, every 6h)
  mediaRoutes.trashStore.startJanitor();

  // Allow long-running >1GB video uploads/downloads without premature 5-min request timeout
  server.requestTimeout = 0;
  server.headersTimeout = 60 * 1000;

  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { createApp, startServer };
