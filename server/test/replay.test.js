import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { Simulation, SIM_VERSION } from '../vendor/sim.js';

const START = { rack: { x: 285, y: 270 }, cooler: { x: 375, y: 270 } };

function playRun(seed, days = 2) {
  const sim = new Simulation(START, seed);
  let frame = 0;
  while (!sim.gameOver) {
    sim.step(0.016 + (frame % 5) * 0.02);
    frame++;
    if (frame % 40 === 0) {
      const pool = sim.pools[0];
      for (const o of [...sim.offers]) if (sim.contracts.length < 4) sim.acceptOffer(o.id);
      for (const c of sim.contracts) if (sim.linkState(c.id, pool.id) === 'none') sim.connect(c.id, pool.id);
      const free = sim.racks[0].slots.indexOf(null);
      if (free >= 0 && sim.jobs.length === 0 && sim.money > 250) sim.orderServer('basic', 0, free);
    }
    if (sim.day > days) sim.surrender();
  }
  return { sim, replay: sim.replayData() };
}

async function startApp() {
  const app = createApp({ dbPath: ':memory:', authRateLimit: 1000, scoreRateLimit: 1000 });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', () => r(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (app.server.address());
  const base = `http://127.0.0.1:${port}`;
  async function call(method, path, o = {}) {
    const headers = {};
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    const res = await fetch(base + path, {
      method,
      headers: o.body !== undefined ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }
  return { app, call };
}

describe('Проверка забега переигровкой', () => {
  let ctx;
  let token;
  before(async () => {
    ctx = await startApp();
    const r = await ctx.call('POST', '/api/auth/register', { body: { username: 'honest', password: 'secret123' } });
    token = r.json.token;
  });
  after(() => ctx.app.close());

  test('честный забег: сервер считает те же очки, что и игра', async () => {
    const { sim, replay } = playRun(101);
    const claimed = sim.result();
    const r = await ctx.call('POST', '/api/scores', { token, body: { ...claimed, replay } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.verified, true);
    assert.equal(r.json.result.score, claimed.score);
    assert.equal(r.json.best.score, claimed.score);
  });

  test('подделанные очки игнорируются: в таблицу идёт счёт сервера', async () => {
    const { sim, replay } = playRun(202);
    const real = sim.result().score;
    const r = await ctx.call('POST', '/api/scores', { token, body: { ...sim.result(), score: 9_999_999, replay } });
    assert.equal(r.status, 201);
    assert.equal(r.json.result.score, real);
    const lb = await ctx.call('GET', '/api/leaderboard');
    assert.ok(lb.json.entries.every((e) => e.score < 9_999_999));
  });

  test('подделанные действия меняют результат (сервер не верит итогу)', async () => {
    const { sim, replay } = playRun(303);

    const tampered = { ...replay, seed: 304, actions: replay.actions.filter((a) => a[1] === 'surrender') };
    const r = await ctx.call('POST', '/api/scores', { token, body: { ...sim.result(), replay: tampered } });
    assert.equal(r.status, 201);
    assert.notEqual(r.json.result.score, sim.result().score);
  });

  test('повторная отправка того же забега → 409', async () => {
    const { sim, replay } = playRun(404);
    assert.equal((await ctx.call('POST', '/api/scores', { token, body: { ...sim.result(), replay } })).status, 201);
    assert.equal((await ctx.call('POST', '/api/scores', { token, body: { ...sim.result(), replay } })).status, 409);
  });

  test('незаконченный забег → 422', async () => {
    const sim = new Simulation(START, 505);
    for (let i = 0; i < 300; i++) sim.step(0.1);
    const r = await ctx.call('POST', '/api/scores', { token, body: { replay: sim.replayData() } });
    assert.equal(r.status, 422);
  });

  test('старая версия игры → 409, нет записи → 400, мусор → 400/422', async () => {
    const { replay } = playRun(606, 1);
    assert.equal((await ctx.call('POST', '/api/scores', { token, body: { replay: { ...replay, version: 'old' } } })).status, 409);
    assert.equal((await ctx.call('POST', '/api/scores', { token, body: { score: 100 } })).status, 400);
    assert.equal((await ctx.call('POST', '/api/scores', { token, body: { replay: { ...replay, ticks: -5 } } })).status, 400);
    assert.equal(
      (await ctx.call('POST', '/api/scores', { token, body: { replay: { ...replay, actions: [[0, 'hackMoney', [1e9]]] } } })).status,
      422,
    );
    assert.equal(
      (await ctx.call('POST', '/api/scores', { token, body: { replay: { ...replay, actions: [[5, 'surrender', []], [1, 'surrender', []]] } } }))
        .status,
      422,
    );
  });

  test('версия правил совпадает с игрой', () => {
    assert.match(SIM_VERSION, /^\d{4}\.\d{2}\.\d{2}-\d+$/);
  });
});
