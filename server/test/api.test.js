import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, validateRun } from '../src/app.js';

async function startApp(opts = {}) {

  const app = createApp({
    dbPath: ':memory:',
    authRateLimit: 1000,
    scoreRateLimit: 1000,
    verifyRun: (body) => ({ run: validateRun(body) }),
    ...opts,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', () => r(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (app.server.address());
  const base = `http://127.0.0.1:${port}`;

  async function call(method, path, o = {}) {

    const headers = {};
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    let body;
    if (o.raw !== undefined) body = o.raw;
    else if (o.body !== undefined) body = JSON.stringify(o.body);
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body });
    const text = await res.text();
    return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
  }
  return { app, call };
}

const run = (over = {}) => ({
  score: 1000,
  days: 30,
  uptime: 0.99,
  completedOk: 500,
  completedBad: 5,
  peakRps: 120.5,
  netWorth: 25000,
  goalsDone: 3,
  bankrupt: false,
  ...over,
});

describe('API', () => {

  let ctx;
  before(async () => {
    ctx = await startApp();
  });
  after(async () => {
    await ctx.app.close();
  });

  const register = async (username, password = 'secret123') => {
    const r = await ctx.call('POST', '/api/auth/register', { body: { username, password } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return /** @type {{token:string, user:{id:number, username:string}}} */ (r.json);
  };

  test('health', async () => {
    const r = await ctx.call('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true });
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
  });

  test('CORS preflight', async () => {
    const r = await ctx.call('OPTIONS', '/api/auth/login');
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.match(r.headers.get('access-control-allow-headers') ?? '', /Authorization/);
  });

  test('регистрация → me → logout → me 401', async () => {
    const reg = await register('Алиса_1');
    assert.match(reg.token, /^[0-9a-f]{64}$/);
    assert.equal(reg.user.username, 'Алиса_1');
    assert.equal(typeof reg.user.id, 'number');

    const me = await ctx.call('GET', '/api/auth/me', { token: reg.token });
    assert.equal(me.status, 200);
    assert.deepEqual(me.json, { user: reg.user });

    const out = await ctx.call('POST', '/api/auth/logout', { token: reg.token });
    assert.equal(out.status, 204);
    assert.equal(out.json, null);

    const me2 = await ctx.call('GET', '/api/auth/me', { token: reg.token });
    assert.equal(me2.status, 401);
    assert.equal(typeof me2.json.error, 'string');
  });

  test('вход: верный пароль, неверный пароль, несуществующий пользователь', async () => {
    const reg = await register('bob', 'hunter22');
    const ok = await ctx.call('POST', '/api/auth/login', { body: { username: 'BOB', password: 'hunter22' } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.user, reg.user);
    assert.notEqual(ok.json.token, reg.token);

    const me = await ctx.call('GET', '/api/auth/me', { token: ok.json.token });
    assert.equal(me.status, 200);

    const bad = await ctx.call('POST', '/api/auth/login', { body: { username: 'bob', password: 'wrong-pass' } });
    assert.equal(bad.status, 401);
    assert.equal(typeof bad.json.error, 'string');

    const none = await ctx.call('POST', '/api/auth/login', { body: { username: 'nobody', password: 'whatever' } });
    assert.equal(none.status, 401);
  });

  test('занятое имя (без учёта регистра, в т.ч. кириллица) → 409', async () => {
    await register('Carol');
    const r = await ctx.call('POST', '/api/auth/register', { body: { username: 'cAROL', password: 'secret123' } });
    assert.equal(r.status, 409);
    await register('Ёжик');
    const r2 = await ctx.call('POST', '/api/auth/register', { body: { username: 'ёЖИК', password: 'secret123' } });
    assert.equal(r2.status, 409);
  });

  test('валидация регистрации → 400', async () => {
    const cases = [
      { username: 'ab', password: 'secret123' },
      { username: 'a'.repeat(21), password: 'secret123' },
      { username: 'with space', password: 'secret123' },
      { username: 'bad!char', password: 'secret123' },
      { username: 'okname', password: '12345' },
      { username: 'okname', password: 'x'.repeat(101) },
      { username: 123, password: 'secret123' },
      { password: 'secret123' },
    ];
    for (const body of cases) {
      const r = await ctx.call('POST', '/api/auth/register', { body });
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(typeof r.json.error, 'string');
    }
    const badJson = await ctx.call('POST', '/api/auth/register', { raw: '{not json' });
    assert.equal(badJson.status, 400);
  });

  test('слишком большое тело → 413', async () => {
    const r = await ctx.call('POST', '/api/auth/register', {
      body: { username: 'big', password: 'x'.repeat(20_000) },
    });
    assert.equal(r.status, 413);
  });

  test('эндпоинты с авторизацией требуют токен', async () => {
    for (const [m, p] of [
      ['GET', '/api/auth/me'],
      ['POST', '/api/auth/logout'],
      ['POST', '/api/scores'],
      ['GET', '/api/leaderboard/me'],
    ]) {
      const r = await ctx.call(m, p, { body: m === 'POST' ? run() : undefined });
      assert.equal(r.status, 401, `${m} ${p}`);
      const r2 = await ctx.call(m, p, { token: 'f'.repeat(64), body: m === 'POST' ? run() : undefined });
      assert.equal(r2.status, 401, `${m} ${p} (чужой токен)`);
    }
  });

  test('валидация результата забега → 400', async () => {
    const { token } = await register('validator');
    const bad = [
      { score: -1 },
      { score: 1.5 },
      { score: 10_000_001 },
      { score: '100' },
      { days: 0 },
      { days: 61 },
      { uptime: 1.01 },
      { uptime: -0.1 },
      { completedOk: 10_001 },
      { completedBad: -1 },
      { goalsDone: 2.5 },
      { peakRps: 'fast' },
      { netWorth: null },
      { bankrupt: 'no' },
    ];
    for (const over of bad) {
      const r = await ctx.call('POST', '/api/scores', { token, body: run(over) });
      assert.equal(r.status, 400, JSON.stringify(over));
      assert.equal(typeof r.json.error, 'string');
    }
    const missing = { ...run() };
    // @ts-expect-error: проверяем тело без поля
    delete missing.bankrupt;
    assert.equal((await ctx.call('POST', '/api/scores', { token, body: missing })).status, 400);
    assert.equal((await ctx.call('POST', '/api/scores', { token, body: [1, 2] })).status, 400);

    const me = await ctx.call('GET', '/api/leaderboard/me', { token });
    assert.deepEqual(me.json, { rank: null, best: null, runs: 0 });
  });

  test('неверный limit → 400, неизвестный путь → 404, не тот метод → 405', async () => {
    for (const l of ['0', '101', 'abc', '5.5']) {
      const r = await ctx.call('GET', `/api/leaderboard?limit=${l}`);
      assert.equal(r.status, 400, l);
    }
    assert.equal((await ctx.call('GET', '/api/nope')).status, 404);
    assert.equal((await ctx.call('GET', '/api/scores')).status, 405);
  });
});

describe('Рекорды и таблица лидеров', () => {

  let ctx;
  before(async () => {
    ctx = await startApp();
  });
  after(async () => {
    await ctx.app.close();
  });

  const register = async (username) => {
    const r = await ctx.call('POST', '/api/auth/register', { body: { username, password: 'secret123' } });
    assert.equal(r.status, 201);
    return /** @type {string} */ (r.json.token);
  };

  const submit = async (token, over) => {
    const r = await ctx.call('POST', '/api/scores', { token, body: run(over) });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json;
  };

  test('отправка, личный рекорд, место, одна строка на игрока', async () => {
    const a = await register('anna');
    const b = await register('boris');
    const c = await register('vera');

    const a1 = await submit(a, { score: 500 });
    assert.equal(typeof a1.id, 'number');
    assert.equal(a1.rank, 1);
    assert.equal(a1.isPersonalBest, true);
    assert.equal(a1.best.score, 500);
    assert.equal(a1.best.bankrupt, false);
    assert.ok(!Number.isNaN(Date.parse(a1.best.createdAt)));

    const b1 = await submit(b, { score: 800, bankrupt: true, days: 12 });
    assert.equal(b1.rank, 1);
    assert.equal(b1.isPersonalBest, true);

    const a2 = await submit(a, { score: 100 });
    assert.equal(a2.isPersonalBest, false);
    assert.equal(a2.best.score, 500);
    assert.equal(a2.rank, 2);
    assert.notEqual(a2.id, a1.id);

    const a3 = await submit(a, { score: 500, days: 5 });
    assert.equal(a3.isPersonalBest, false);
    assert.equal(a3.best.days, 30);

    const a4 = await submit(a, { score: 900, uptime: 0.5, completedOk: 42 });
    assert.equal(a4.isPersonalBest, true);
    assert.equal(a4.rank, 1);
    assert.equal(a4.best.score, 900);
    assert.equal(a4.best.uptime, 0.5);

    const c1 = await submit(c, { score: 800 });
    assert.equal(c1.rank, 3);

    const lb = await ctx.call('GET', '/api/leaderboard');
    assert.equal(lb.status, 200);
    const entries = lb.json.entries;
    assert.equal(entries.length, 3, 'одна строка на игрока');
    assert.deepEqual(
      entries.map((/** @type {any} */ e) => [e.rank, e.username, e.score]),
      [
        [1, 'anna', 900],
        [2, 'boris', 800],
        [3, 'vera', 800],
      ],
    );
    assert.deepEqual(Object.keys(entries[0]).sort(), [
      'bankrupt',
      'completedOk',
      'createdAt',
      'days',
      'rank',
      'score',
      'uptime',
      'username',
    ]);
    assert.equal(entries[0].completedOk, 42);
    assert.equal(entries[1].bankrupt, true);
    assert.equal(entries[1].days, 12);

    const lim = await ctx.call('GET', '/api/leaderboard?limit=2');
    assert.equal(lim.json.entries.length, 2);

    const meA = await ctx.call('GET', '/api/leaderboard/me', { token: a });
    assert.equal(meA.status, 200);
    assert.equal(meA.json.rank, 1);
    assert.equal(meA.json.best.score, 900);
    assert.equal(meA.json.runs, 4);

    const meC = await ctx.call('GET', '/api/leaderboard/me', { token: c });
    assert.equal(meC.json.rank, 3);
    assert.equal(meC.json.runs, 1);

    const d = await register('dima');
    const meD = await ctx.call('GET', '/api/leaderboard/me', { token: d });
    assert.deepEqual(meD.json, { rank: null, best: null, runs: 0 });
  });
});

test('лимит попыток входа → 429', async () => {
  const ctx = await startApp({ authRateLimit: 3 });
  try {
    for (let i = 0; i < 3; i++) {
      const r = await ctx.call('POST', '/api/auth/login', { body: { username: 'x_user', password: 'secret123' } });
      assert.equal(r.status, 401);
    }
    const r = await ctx.call('POST', '/api/auth/login', { body: { username: 'x_user', password: 'secret123' } });
    assert.equal(r.status, 429);
    assert.equal(typeof r.json.error, 'string');
    const reg = await ctx.call('POST', '/api/auth/register', { body: { username: 'x_user', password: 'secret123' } });
    assert.equal(reg.status, 429);
  } finally {
    await ctx.app.close();
  }
});

test('база в файле переживает перезапуск', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'uptime-test-'));
  const dbPath = join(dir, 'nested', 'uptime.db');
  try {
    let ctx = await startApp({ dbPath });
    const reg = await ctx.call('POST', '/api/auth/register', { body: { username: 'persist', password: 'secret123' } });
    await ctx.call('POST', '/api/scores', { token: reg.json.token, body: run({ score: 77 }) });
    await ctx.app.close();

    ctx = await startApp({ dbPath });
    const me = await ctx.call('GET', '/api/leaderboard/me', { token: reg.json.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.best.score, 77);
    await ctx.app.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
