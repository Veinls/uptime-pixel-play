import { HttpError } from './errors.js';
import { Simulation, SIM_VERSION, TICK } from '../vendor/sim.js';

const MAX_TICKS = Math.ceil((21 * 90) / TICK) + 100;

const MAX_ACTIONS = 50_000;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function verifyReplay(body) {
  const b = /** @type {any} */ (body);
  const r = b && typeof b === 'object' ? b.replay : undefined;
  if (!r || typeof r !== 'object') {
    throw new HttpError(400, 'Нет записи забега: обнови игру');
  }
  if (r.version !== SIM_VERSION) {
    throw new HttpError(409, 'Версия игры устарела: обнови страницу и сыграй заново');
  }
  if (!Number.isInteger(r.seed) || r.seed < 1 || r.seed > 0xffffffff) {
    throw new HttpError(400, 'Запись забега повреждена (зерно)');
  }
  const pos = (p) => p && isNum(p.x) && isNum(p.y);
  if (!r.start || !pos(r.start.rack) || !pos(r.start.cooler)) {
    throw new HttpError(400, 'Запись забега повреждена (старт)');
  }
  if (!Number.isInteger(r.ticks) || r.ticks < 0 || r.ticks > MAX_TICKS) {
    throw new HttpError(400, 'Запись забега повреждена (длина)');
  }
  if (!Array.isArray(r.actions) || r.actions.length > MAX_ACTIONS) {
    throw new HttpError(400, 'Запись забега повреждена (действия)');
  }
  for (const a of r.actions) {
    if (!Array.isArray(a) || a.length !== 3 || !Number.isInteger(a[0]) || typeof a[1] !== 'string' || !Array.isArray(a[2])) {
      throw new HttpError(400, 'Запись забега повреждена (действие)');
    }
  }

  let sim;
  try {
    sim = Simulation.replay(
      { version: r.version, seed: r.seed, start: r.start, ticks: r.ticks, actions: r.actions },
      MAX_TICKS,
    );
  } catch {
    throw new HttpError(422, 'Запись забега не прошла проверку');
  }
  if (!sim.gameOver) {
    throw new HttpError(422, 'Забег не закончен: отправить можно только итог года или банкротство');
  }
  const res = sim.result();
  return {
    seed: r.seed,
    version: r.version,
    run: {
      score: Math.max(0, Math.min(10_000_000, Math.round(res.score))),
      days: Math.max(1, Math.min(60, Math.round(res.days))),
      uptime: Math.max(0, Math.min(1, res.uptime)),
      completedOk: res.completedOk,
      completedBad: res.completedBad,
      peakRps: res.peakRps,
      netWorth: res.netWorth,
      goalsDone: res.goalsDone,
      bankrupt: res.bankrupt,
    },
  };
}
