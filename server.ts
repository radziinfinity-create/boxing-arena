import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { getOrCreateDailyQuestsSelection } from './src/server/dailyQuests.ts';
import {
  getGuildWarState,
  joinGuildWar,
  pickRandomOpponentGuild,
  recordGuildWarPlayerWin,
  startGuildWarScheduler,
} from './src/server/guildWar.ts';
import { setupMultiplayerServer, verifyFirebaseBearerToken } from './src/server/multiplayer.ts';

const PORT = 3000;
const app = express();
app.use(express.json({ limit: '1mb' }));

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeGuildPayload(body: unknown): {
  guildId: string;
  guildName: string;
  guildTag: string;
  bannerColor: string;
} | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const guildId = typeof b.guildId === 'string' ? b.guildId.trim() : '';
  const guildName = typeof b.guildName === 'string' ? b.guildName.trim().slice(0, 28) : '';
  const guildTag =
    typeof b.guildTag === 'string'
      ? b.guildTag.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)
      : '';
  const bannerColor = typeof b.bannerColor === 'string' ? b.bannerColor.trim().slice(0, 32) : '#DC2626';
  if (!VALID_ID_RE.test(guildId) || guildName.length < 3 || guildTag.length < 2) {
    return null;
  }
  return { guildId, guildName, guildTag, bannerColor };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, persistence: 'firebase-firestore' });
});

app.get('/api/daily-quests', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getOrCreateDailyQuestsSelection());
});

app.get('/api/guild-war', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getGuildWarState());
});

app.post('/api/guild-war/join', async (req, res) => {
  const uid = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!uid) {
    res.status(401).json({ error: 'Sign in required to join a Guild War.' });
    return;
  }
  const payload = sanitizeGuildPayload(req.body);
  if (!payload) {
    res.status(400).json({ error: 'Valid guild details are required.' });
    return;
  }
  try {
    const result = joinGuildWar(payload);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to join Guild War.',
    });
  }
});

app.post('/api/guild-war/pick-opponent', async (req, res) => {
  const uid = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!uid) {
    res.status(401).json({ error: 'Sign in required to pick a Guild War opponent.' });
    return;
  }
  const guildId = typeof req.body?.guildId === 'string' ? req.body.guildId.trim() : '';
  if (!VALID_ID_RE.test(guildId)) {
    res.status(400).json({ error: 'Invalid guildId.' });
    return;
  }
  try {
    const result = pickRandomOpponentGuild({ guildId });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to pick enemy guild.',
    });
  }
});

app.post('/api/guild-war/record-win', async (req, res) => {
  const uid = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!uid) {
    res.status(401).json({ error: 'Sign in required to credit Guild War points.' });
    return;
  }
  const payload = sanitizeGuildPayload(req.body);
  const combatStyle = typeof req.body?.combatStyle === 'string' ? req.body.combatStyle.trim() : '';
  const matchId = typeof req.body?.matchId === 'string' ? req.body.matchId.trim().slice(0, 128) : '';
  if (!payload || !combatStyle || !matchId) {
    res.status(400).json({ error: 'Missing guild war win payload.' });
    return;
  }
  const result = recordGuildWarPlayerWin({
    ...payload,
    combatStyle,
    matchId,
  });
  res.json(result);
});

async function startServer(): Promise<void> {
  const httpServer = http.createServer(app);
  setupMultiplayerServer(httpServer);
  startGuildWarScheduler();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Boxing Arena server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
