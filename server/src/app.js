import { createServer } from 'node:http';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { openDatabase } from './db.js';

const scryptAsync = /** @type {(pw: string, salt: Buffer, keylen: number) => Promise<Buffer>} */ (
  promisify(scrypt)
);

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 10 * 1024;
const SCRYPT_KEYLEN = 64;
const USERNAME_RE = /^[A-Za-zА-Яа-яЁё0-9_-]{3,20}$/u;

import { HttpError } from './errors.js';
import { verifyReplay } from './verify.js';

export { HttpError };

const MAX_SCORE_BODY_BYTES = 1024 * 1024;

export function createRateLimiter(max, windowMs) {

  const hits = new Map();
  return {

    hit(key) {
      const now = Date.now();
      let entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(key, entry);
      }
      entry.count++;
      return entry.count <= max;
    },

    sweep() {
      const now = Date.now();
      for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
    },
  };
}

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

const hashPassword = (password, salt) => scryptAsync(password.normalize('NFKC'), salt, SCRYPT_KEYLEN);

function intField(body, key, min, max) {
  const v = body[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new HttpError(400, `Поле «${key}» должно быть целым числом от ${min} до ${max}`);
  }
  return v;
}

function numField(body, key, min, max) {
  const v = body[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new HttpError(400, `Поле «${key}» должно быть числом от ${min} до ${max}`);
  }
  return v;
}

export function validateRun(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Ожидался JSON-объект с результатом забега');
  }
  const b = /** @type {Record<string, unknown>} */ (body);
  const run = {
    score: intField(b, 'score', 0, 10_000_000),
    days: intField(b, 'days', 1, 60),
    uptime: numField(b, 'uptime', 0, 1),
    completedOk: intField(b, 'completedOk', 0, 10_000),
    completedBad: intField(b, 'completedBad', 0, 10_000),
    peakRps: numField(b, 'peakRps', 0, 1_000_000),
    netWorth: numField(b, 'netWorth', -1_000_000_000, 1_000_000_000),
    goalsDone: intField(b, 'goalsDone', 0, 10_000),
    bankrupt: false,
  };
  if (typeof b.bankrupt !== 'boolean') {
    throw new HttpError(400, 'Поле «bankrupt» должно быть true или false');
  }
  run.bankrupt = b.bankrupt;
  return run;
}

function validateCredentials(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Ожидался JSON-объект с полями username и password');
  }
  const { username, password } = /** @type {Record<string, unknown>} */ (body);
  if (typeof username !== 'string' || typeof password !== 'string') {
    throw new HttpError(400, 'Нужно указать имя пользователя и пароль');
  }
  return { username: username.trim(), password };
}

function checkUsername(username) {
  if (!USERNAME_RE.test(username)) {
    throw new HttpError(
      400,
      'Имя пользователя: от 3 до 20 символов — латиница, кириллица, цифры, «_» и «-»',
    );
  }
}

function checkPassword(password) {
  const len = [...password].length;
  if (len < 6 || len > 100) {
    throw new HttpError(400, 'Пароль должен быть длиной от 6 до 100 символов');
  }
}

function readJson(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      reject(new HttpError(413, 'Слишком большой запрос'));
      req.resume();
      return;
    }

    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new HttpError(413, 'Слишком большой запрос'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.trim() === '') return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, 'Некорректный JSON в теле запроса'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, data) {
  if (data === undefined) {
    res.writeHead(status);
    res.end();
    return;
  }
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

export function createApp(opts = {}) {
  const db = openDatabase(opts.dbPath ?? ':memory:');
  const limiter = createRateLimiter(opts.authRateLimit ?? 20, opts.authRateWindowMs ?? 10 * 60 * 1000);
  const trustProxy = opts.trustProxy ?? false;

  const verifyRun = opts.verifyRun ?? verifyReplay;
  const scoreLimiter = createRateLimiter(opts.scoreRateLimit ?? 20, 10 * 60 * 1000);

  // --- Подготовленные запросы ---
  const q = {
    insertUser: db.prepare(
      'INSERT INTO users (username, username_lower, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)',
    ),
    userByLower: db.prepare('SELECT * FROM users WHERE username_lower = ?'),
    insertSession: db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    ),
    sessionUser: db.prepare(
      `SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    insertRun: db.prepare(
      `INSERT INTO runs (user_id, score, days, uptime, completed_ok, completed_bad, peak_rps,
                         net_worth, goals_done, bankrupt, created_at, seed, sim_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    runBySeed: db.prepare('SELECT id FROM runs WHERE user_id = ? AND seed = ?'),

    userBest: db.prepare(
      'SELECT * FROM runs WHERE user_id = ? ORDER BY score DESC, id ASC LIMIT 1',
    ),
    userRunCount: db.prepare('SELECT COUNT(*) AS n FROM runs WHERE user_id = ?'),

    rankOf: db.prepare(
      `WITH best AS (
         SELECT user_id, score, MIN(id) AS id FROM (
           SELECT user_id, score, id,
                  MAX(score) OVER (PARTITION BY user_id) AS top
           FROM runs
         ) WHERE score = top GROUP BY user_id
       )
       SELECT 1 + COUNT(*) AS rank FROM best
       WHERE score > ? OR (score = ? AND id < ?)`,
    ),
    leaderboard: db.prepare(
      `WITH ranked AS (
         SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.user_id ORDER BY r.score DESC, r.id ASC) AS rn
         FROM runs r
       )
       SELECT ranked.*, u.username FROM ranked JOIN users u ON u.id = ranked.user_id
       WHERE rn = 1
       ORDER BY ranked.score DESC, ranked.id ASC
       LIMIT ?`,
    ),
  };

  const runToBest = (row) => ({
    score: row.score,
    days: row.days,
    uptime: row.uptime,
    completedOk: row.completed_ok,
    completedBad: row.completed_bad,
    peakRps: row.peak_rps,
    netWorth: row.net_worth,
    goalsDone: row.goals_done,
    bankrupt: row.bankrupt === 1,
    createdAt: new Date(row.created_at).toISOString(),
  });

  const rankFor = (bestRow) =>
                                 (q.rankOf.get(bestRow.score, bestRow.score, bestRow.id)).rank;

  function createSession(userId) {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    q.insertSession.run(hashToken(token), userId, now, now + SESSION_TTL_MS);
    return token;
  }

  function bearerToken(req) {
    const header = req.headers.authorization ?? '';
    const m = /^Bearer\s+([0-9a-f]{64})$/i.exec(header.trim());
    return m ? m[1].toLowerCase() : null;
  }

  function requireUser(req) {
    const token = bearerToken(req);
    const row = token ?                    (q.sessionUser.get(hashToken(token), Date.now())) : undefined;
    if (!row) throw new HttpError(401, 'Требуется вход в аккаунт');
    return { id: row.id, username: row.username };
  }

  function clientIp(req) {
    if (trustProxy) {
      const fwd = req.headers['x-forwarded-for'];
      const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
      if (first) return first;
    }
    return req.socket.remoteAddress ?? 'unknown';
  }

  function checkRateLimit(req) {
    if (!limiter.hit(clientIp(req))) {
      throw new HttpError(429, 'Слишком много попыток. Попробуйте через несколько минут');
    }
  }

  // --- Обработчики ---

  const routes = {
    'GET /api/health': async () => [200, { ok: true }],

    'POST /api/auth/register': async (req) => {
      checkRateLimit(req);
      const { username, password } = validateCredentials(await readJson(req));
      checkUsername(username);
      checkPassword(password);
      const lower = username.toLowerCase();
      if (q.userByLower.get(lower)) throw new HttpError(409, 'Это имя пользователя уже занято');
      const salt = randomBytes(16);
      const hash = await hashPassword(password, salt);
      let id;
      try {
        const info = q.insertUser.run(username, lower, hash.toString('hex'), salt.toString('hex'), Date.now());
        id = Number(info.lastInsertRowid);
      } catch (err) {

        if (/UNIQUE/i.test(String(/** @type {Error} */ (err).message))) {
          throw new HttpError(409, 'Это имя пользователя уже занято');
        }
        throw err;
      }
      const token = createSession(id);
      return [201, { token, user: { id, username } }];
    },

    'POST /api/auth/login': async (req) => {
      checkRateLimit(req);
      const { username, password } = validateCredentials(await readJson(req));
      const row = /** @type {any} */ (q.userByLower.get(username.toLowerCase()));

      const salt = row ? Buffer.from(row.password_salt, 'hex') : randomBytes(16);
      const hash = await hashPassword(password, salt);
      const expected = row ? Buffer.from(row.password_hash, 'hex') : randomBytes(SCRYPT_KEYLEN);
      const ok = expected.length === hash.length && timingSafeEqual(hash, expected);
      if (!row || !ok) throw new HttpError(401, 'Неверное имя пользователя или пароль');
      const token = createSession(row.id);
      return [200, { token, user: { id: row.id, username: row.username } }];
    },

    'GET /api/auth/me': async (req) => [200, { user: requireUser(req) }],

    'POST /api/auth/logout': async (req) => {
      requireUser(req);
      const token = /** @type {string} */ (bearerToken(req));
      q.deleteSession.run(hashToken(token));
      return [204];
    },

    'POST /api/scores': async (req) => {
      const user = requireUser(req);
      if (!scoreLimiter.hit(`u${user.id}`)) {
        throw new HttpError(429, 'Слишком много попыток, подожди немного');
      }

      const { run, seed = null, version = null } = verifyRun(await readJson(req, MAX_SCORE_BODY_BYTES));
      if (seed !== null && q.runBySeed.get(user.id, seed)) {
        throw new HttpError(409, 'Этот забег уже отправлен');
      }
      const prevBest = /** @type {any} */ (q.userBest.get(user.id));
      const info = q.insertRun.run(
        user.id,
        run.score,
        run.days,
        run.uptime,
        run.completedOk,
        run.completedBad,
        run.peakRps,
        run.netWorth,
        run.goalsDone,
        run.bankrupt ? 1 : 0,
        Date.now(),
        seed,
        version,
      );
      const id = Number(info.lastInsertRowid);
      const best = /** @type {any} */ (q.userBest.get(user.id));
      return [
        201,
        {
          id,
          rank: rankFor(best),
          best: runToBest(best),
          isPersonalBest: !prevBest || run.score > prevBest.score,

          result: run,
          verified: seed !== null,
        },
      ];
    },

    'GET /api/leaderboard': async (_req, url) => {
      const raw = url.searchParams.get('limit');
      let limit = 20;
      if (raw !== null) {
        limit = Number(raw);
        if (!/^\d+$/.test(raw) || limit < 1 || limit > 100) {
          throw new HttpError(400, 'Параметр limit должен быть целым числом от 1 до 100');
        }
      }
      const rows = /** @type {any[]} */ (q.leaderboard.all(limit));
      return [
        200,
        {
          entries: rows.map((r, i) => ({
            rank: i + 1,
            username: r.username,
            score: r.score,
            days: r.days,
            uptime: r.uptime,
            completedOk: r.completed_ok,
            bankrupt: r.bankrupt === 1,
            createdAt: new Date(r.created_at).toISOString(),
          })),
        },
      ];
    },

    'GET /api/leaderboard/me': async (req) => {
      const user = requireUser(req);
      const best = /** @type {any} */ (q.userBest.get(user.id));
      const { n } = /** @type {{n:number}} */ (q.userRunCount.get(user.id));
      return [
        200,
        {
          rank: best ? rankFor(best) : null,
          best: best ? runToBest(best) : null,
          runs: n,
        },
      ];
    },
  };

  const knownPaths = new Set(Object.keys(routes).map((k) => k.split(' ')[1]));

  const server = createServer(async (req, res) => {
    for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v);
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      const handler = routes[`${req.method} ${path}`];
      if (!handler) {
        if (knownPaths.has(path)) throw new HttpError(405, 'Метод не поддерживается');
        throw new HttpError(404, 'Не найдено');
      }
      const [status, data] = await handler(req, url);
      send(res, status, data);
    } catch (err) {
      if (err instanceof HttpError) {
        send(res, err.status, { error: err.message });
      } else {
        console.error('Необработанная ошибка:', err);
        send(res, 500, { error: 'Внутренняя ошибка сервера' });
      }
    }
  });

  const cleanup = () => {
    q.deleteExpired.run(Date.now());
    limiter.sweep();
  };
  cleanup();
  const timer = setInterval(cleanup, 60 * 60 * 1000);
  timer.unref();

  async function close() {
    clearInterval(timer);
    await new Promise((resolve) => {
      server.close(() => resolve(undefined));
      server.closeIdleConnections();

      setTimeout(() => server.closeAllConnections(), 5000).unref();
    });
    if (db.isOpen) db.close();
  }

  return { server, db, close };
}
