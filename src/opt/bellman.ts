// Выбор режимов серверных пулов — динамическое программирование по схеме Беллмана.
//
//   V_k(s) = max по a ∈ A_k(s) [ G_k(s, a) − E_k(s, a) + V_{k+1}(T_k(s, a)) ],   V_H(s) = 0
//
// Этап k — игровой интервал, состояние s — уровни нагрева пулов, управление a — набор режимов всех пулов.
// A_k(s): режим доступен, если пул работает, нагрев после интервала не выше предела,
// а суммарное потребление всех пулов укладывается в ввод питания.
// G_k приходит снаружи (в игре его считает симплекс-метод), поэтому модуль не знает ни про игру, ни про клиентов.

export interface PoolMode {
  name: string;

  cpu: number;

  power: number;

  heat: number;
}

export interface PoolStage {

  available: boolean;

  basePower: number;

  serverPower: number;

  cooling: number;
}

export interface BellmanStage {
  pools: PoolStage[];

  supply: number;

  powerPrice: number;

  fixedCost: number;
}

export interface BellmanInput {
  stages: BellmanStage[];

  heat: number[];
  maxHeat: number;

  modes: PoolMode[];

  income: (stage: number, action: number[]) => number;
}

export interface BellmanOption {
  action: number[];
  power: number;
  heatAfter: number[];

  rejected: null | 'power' | 'heat';

  income: number;

  cost: number;

  next: number;
  total: number;
}

export interface BellmanPlan {

  value: number;

  path: BellmanOption[];

  options: BellmanOption[];

  states: number;

  checked: number;
}

function actionsOf(stage: BellmanStage, modeCount: number): number[][] {
  let out: number[][] = [[]];
  for (const p of stage.pools) {
    const ms = p.available ? Array.from({ length: modeCount }, (_, i) => i) : [0];
    out = out.flatMap((a) => ms.map((m) => [...a, m]));
  }
  return out;
}

export function stagePower(stage: BellmanStage, action: number[], modes: PoolMode[]): number {
  return stage.pools.reduce((s, p, i) => s + p.basePower + p.serverPower * modes[action[i]].power, 0);
}

export function heatAfter(heat: number, pool: PoolStage, mode: PoolMode): number {
  return Math.max(0, heat + mode.heat - pool.cooling);
}

export function solveBellman(inp: BellmanInput): BellmanPlan {
  const H = inp.stages.length;
  const memo = new Map<string, { value: number; best: BellmanOption | null }>();
  const actions = inp.stages.map((s) => actionsOf(s, inp.modes.length));
  let checked = 0;

  const evaluate = (k: number, heat: number[], action: number[]): BellmanOption => {
    checked++;
    const stage = inp.stages[k];
    const power = stagePower(stage, action, inp.modes);
    const after = heat.map((h, i) => heatAfter(h, stage.pools[i], inp.modes[action[i]]));
    const o: BellmanOption = { action, power, heatAfter: after, rejected: null, income: 0, cost: 0, next: 0, total: -Infinity };
    if (after.some((h) => h > inp.maxHeat)) o.rejected = 'heat';
    else if (power > stage.supply + 1e-9) o.rejected = 'power';
    if (o.rejected) return o;
    o.income = inp.income(k, action);
    o.cost = power * stage.powerPrice + stage.fixedCost;
    o.next = value(k + 1, after).value;
    o.total = o.income - o.cost + o.next;
    return o;
  };

  const pick = (options: BellmanOption[]) => {
    let best: BellmanOption | null = null;
    for (const o of options) if (!o.rejected && (!best || o.total > best.total + 1e-9)) best = o;
    return best;
  };

  function value(k: number, heat: number[]): { value: number; best: BellmanOption | null } {
    if (k === H) return { value: 0, best: null };
    const key = `${k}|${heat.join(',')}`;
    const known = memo.get(key);
    if (known) return known;
    const best = pick(actions[k].map((a) => evaluate(k, heat, a)));
    const res = { value: best ? best.total : -Infinity, best };
    memo.set(key, res);
    return res;
  }

  const options = actions[0].map((a) => evaluate(0, inp.heat, a));
  const first = pick(options);
  if (!first) throw new Error('Беллман: нет ни одного допустимого набора режимов');
  const path = [first];
  while (path.length < H) {
    const next = value(path.length, path[path.length - 1].heatAfter).best;
    if (!next) break;
    path.push(next);
  }
  return { value: first.total, path, options, states: memo.size + 1, checked };
}
