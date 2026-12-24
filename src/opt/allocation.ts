// Распределение клиентских запросов между серверными пулами — задача линейного программирования.
//
//   G = max  Σ_i p_i Σ_j x_ij − Σ_i q_i (D_i − Σ_j x_ij)
//   при      Σ_j x_ij ≤ D_i                       спрос клиента
//            Σ_i c_i x_ij ≤ C_j                   CPU пула (зависит от режима)
//            Σ_i m_i x_ij ≤ M_j                   RAM пула
//            Σ_i b_i x_ij ≤ B_j                   сеть пула
//            Σ_i x_ij ≤ L_j                       пропускная способность балансировщика
//            x_ij ≥ 0,  x_ij = 0 без физического подключения
//
// Переменных для отсутствующих подключений и простаивающих пулов в задаче просто нет.
// Все ограничения вида ≤ с неотрицательной правой частью, поэтому начальный базис — добавочные
// переменные (нулевое распределение), и первая фаза не нужна.
// Модуль не знает про игру: только числа на входе и выходе.
import { solve, type LinearProgram, type SimplexResult, type SimplexStep } from './simplex';

export interface FlowClient {
  id: number;
  name: string;

  demand: number;

  price: number;

  penalty: number;

  cpu: number;
  ram: number;
  net: number;
}

export interface FlowPool {
  id: number;
  name: string;

  cpu: number;
  ram: number;
  net: number;

  throughput: number;
}

export interface FlowInput {
  clients: FlowClient[];
  pools: FlowPool[];

  links: [number, number][];
}

export interface FlowLimit {
  kind: 'demand' | 'cpu' | 'ram' | 'net' | 'throughput';

  id: number;
  label: string;
  used: number;
  limit: number;

  active: boolean;
}

export interface FlowResult {

  x: Record<string, number>;

  served: Record<number, number>;
  revenue: number;
  penalty: number;

  total: number;
  iterations: number;
}

export const flowKey = (client: number, pool: number) => `x:${client}:${pool}`;

const poolOn = (p: FlowPool) => p.cpu > 0 && p.ram > 0 && p.net > 0 && p.throughput > 0;

function openPairs(inp: FlowInput): { c: FlowClient; p: FlowPool; key: string }[] {
  const has = new Set(inp.links.map(([c, p]) => flowKey(c, p)));
  const out: { c: FlowClient; p: FlowPool; key: string }[] = [];
  for (const c of inp.clients) {
    if (c.demand <= 0) continue;
    for (const p of inp.pools) {
      const key = flowKey(c.id, p.id);
      if (poolOn(p) && has.has(key)) out.push({ c, p, key });
    }
  }
  return out;
}

export function buildFlowLP(inp: FlowInput): LinearProgram {
  const pairs = openPairs(inp);
  const constraints: LinearProgram['constraints'] = [];
  for (const c of inp.clients) {
    const mine = pairs.filter((v) => v.c === c);
    if (mine.length > 0) {
      constraints.push({ name: `D:${c.id}`, coef: Object.fromEntries(mine.map((v) => [v.key, 1])), sense: '<=', rhs: c.demand });
    }
  }
  for (const p of inp.pools) {
    const mine = pairs.filter((v) => v.p === p);
    if (mine.length === 0) continue;
    const row = (name: string, a: (c: FlowClient) => number, rhs: number) =>
      constraints.push({ name: `${name}:${p.id}`, coef: Object.fromEntries(mine.map((v) => [v.key, a(v.c)])), sense: '<=', rhs });
    row('C', (c) => c.cpu, p.cpu);
    row('M', (c) => c.ram, p.ram);
    row('B', (c) => c.net, p.net);
    row('L', () => 1, p.throughput);
  }
  return {
    variables: pairs.map((v) => v.key),
    objective: Object.fromEntries(pairs.map((v) => [v.key, -(v.c.price + v.c.penalty)])),
    constraints,
  };
}

export const idlePenalty = (inp: FlowInput) => inp.clients.reduce((s, c) => s + c.penalty * c.demand, 0);

function toResult(inp: FlowInput, r: SimplexResult): FlowResult {
  if (r.status !== 'optimal') throw new Error(`симплекс-метод: ${r.status}`);
  const x: Record<string, number> = {};
  const served: Record<number, number> = {};
  let revenue = 0;
  let penalty = 0;
  for (const c of inp.clients) {
    let sum = 0;
    for (const p of inp.pools) {
      const v = Math.max(0, r.values[flowKey(c.id, p.id)] ?? 0);
      if (v > 0) x[flowKey(c.id, p.id)] = v;
      sum += v;
    }
    served[c.id] = Math.min(c.demand, sum);
    revenue += c.price * served[c.id];
    penalty += c.penalty * (c.demand - served[c.id]);
  }
  return { x, served, revenue, penalty, total: revenue - penalty, iterations: r.iterations };
}

export function solveFlow(inp: FlowInput): FlowResult {
  return toResult(inp, solve(buildFlowLP(inp)));
}

export function traceFlow(inp: FlowInput): { result: FlowResult; steps: SimplexStep[] } {
  const r = solve(buildFlowLP(inp), 'dantzig', true);
  return { result: toResult(inp, r), steps: r.steps };
}

export function flowLimits(inp: FlowInput, res: FlowResult): FlowLimit[] {
  const out: FlowLimit[] = [];
  const add = (kind: FlowLimit['kind'], id: number, label: string, used: number, limit: number) =>
    out.push({ kind, id, label, used, limit, active: limit - used <= 1e-6 });
  for (const c of inp.clients) add('demand', c.id, `спрос ${c.name}`, res.served[c.id] ?? 0, c.demand);
  for (const p of inp.pools) {
    const sum = (a: (c: FlowClient) => number) => inp.clients.reduce((s, c) => s + a(c) * (res.x[flowKey(c.id, p.id)] ?? 0), 0);
    add('cpu', p.id, `CPU ${p.name}`, sum((c) => c.cpu), p.cpu);
    add('ram', p.id, `RAM ${p.name}`, sum((c) => c.ram), p.ram);
    add('net', p.id, `сеть ${p.name}`, sum((c) => c.net), p.net);
    add('throughput', p.id, `балансир ${p.name}`, sum(() => 1), p.throughput);
  }
  return out;
}

export class FlowSolver {
  private cache = new Map<string, FlowResult>();
  solved = 0;
  reused = 0;

  constructor(private limit = 4000) {}

  solve(inp: FlowInput): FlowResult {
    const key = JSON.stringify([
      inp.clients.map((c) => [c.id, c.demand, c.price, c.penalty, c.cpu, c.ram, c.net]),
      inp.pools.map((p) => [p.id, p.cpu, p.ram, p.net, p.throughput]),
      inp.links,
    ]);
    const hit = this.cache.get(key);
    if (hit) {
      this.reused++;
      return hit;
    }
    const res = solveFlow(inp);
    this.solved++;
    if (this.cache.size >= this.limit) this.cache.clear();
    this.cache.set(key, res);
    return res;
  }
}
