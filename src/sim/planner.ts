import { BALANCE, MODES } from '../config';
import { flowKey, flowLimits, idlePenalty, traceFlow, type FlowClient, type FlowInput, type FlowLimit, type FlowResult, type FlowSolver } from '../opt/allocation';
import { solveBellman, type BellmanInput, type BellmanOption, type BellmanPlan } from '../opt/bellman';
import type { PoolSpec } from './infra';

export interface StageData {
  label: string;
  pools: PoolSpec[];
  supply: number;
  upkeep: number;
  clients: FlowClient[];
  links: [number, number][];
}

export interface Plan {
  bellman: BellmanPlan;
  flow: FlowInput;
  result: FlowResult;
  limits: FlowLimit[];

  solved: number;
  reused: number;
}

export interface AlgoLogEntry {
  id: number;
  day: number;
  slot: number;
  algo: 'bellman' | 'simplex';
  title: string;
  input: string[];
  steps: string[];
  solution: string[];
  checks: { text: string; active: boolean }[];

  fact: string[];
}

export type AlgoLogDraft = Omit<AlgoLogEntry, 'id' | 'day' | 'slot' | 'fact'>;

export function flowInput(stage: StageData, action: number[]): FlowInput {
  return {
    clients: stage.clients,
    links: stage.links,
    pools: stage.pools.map((p, i) => {
      const on = p.available && MODES[action[i]].cpu > 0;
      return {
        id: p.id,
        name: p.name,
        cpu: on ? p.cpu * MODES[action[i]].cpu : 0,
        ram: on ? p.ram : 0,
        net: on ? p.net : 0,
        throughput: on ? p.throughput : 0,
      };
    }),
  };
}

export function bellmanInput(stages: StageData[], heat: number[], solver: FlowSolver): BellmanInput {
  return {
    heat,
    maxHeat: BALANCE.maxHeat,
    modes: MODES,
    stages: stages.map((s) => ({ pools: s.pools, supply: s.supply, powerPrice: BALANCE.powerPrice, fixedCost: s.upkeep })),
    income: (k, action) => solver.solve(flowInput(stages[k], action)).total,
  };
}

export function makePlan(stages: StageData[], heat: number[], solver: FlowSolver): Plan {
  const { solved, reused } = solver;
  const bellman = solveBellman(bellmanInput(stages, heat, solver));
  const calls = { solved: solver.solved - solved, reused: solver.reused - reused };
  const flow = flowInput(stages[0], bellman.path[0].action);
  const result = solver.solve(flow);
  return { bellman, flow, result, limits: flowLimits(flow, result), ...calls };
}

export function explainPoolMode(plan: Plan, poolId: number): string {
  const i = plan.flow.pools.findIndex((p) => p.id === poolId);
  if (i < 0) return 'Пул ещё не участвует в текущем расчёте.';
  const chosen = plan.bellman.path[0];
  const alternatives = plan.bellman.options.filter((o) => o.action[i] !== chosen.action[i]);
  const legal = alternatives.filter((o) => !o.rejected).sort((a, b) => b.total - a.total);
  const best = legal[0];
  const heat = alternatives.filter((o) => o.rejected === 'heat').length;
  const power = alternatives.filter((o) => o.rejected === 'power').length;
  const chosenText = `Выбран ${MODES[chosen.action[i]].name}: сейчас ${(chosen.income - chosen.cost).toFixed(1)}$, дальше ${chosen.next.toFixed(1)}$.`;
  const compare = best ? `Лучший другой набор (пул ${MODES[best.action[i]].name}): всего ${best.total.toFixed(1)}$ против ${chosen.total.toFixed(1)}$.` : 'Другого допустимого набора режимов не найдено.';
  return `${chosenText}\n${compare}\nОтклонено наборов: нагрев ${heat}, питание ${power}.\nНаборы учитывают оба пула и план на ${plan.bellman.path.length} интервала.`;
}

// ---------- Журнал ----------

const n1 = (v: number) => (Math.abs(v) < 0.05 ? '0' : v.toFixed(1));
const usd = (v: number) => `${v < -0.05 ? '-' : ''}$${Math.abs(v).toFixed(1)}`;

const modesText = (stage: StageData, action: number[]) => stage.pools.map((p, i) => `${p.name}:${MODES[action[i]].name}`).join(' ');

export function bellmanLog(stages: StageData[], heat: number[], plan: Plan): AlgoLogDraft {
  const b = plan.bellman;
  const best = b.path[0];
  const cur = stages[0];
  const input: string[] = [`нагрев сейчас: ${cur.pools.map((p, i) => `${p.name}=${heat[i]}`).join(', ')} (предел ${BALANCE.maxHeat})`];
  stages.forEach((s, k) => {
    const demand = n1(s.clients.reduce((a, c) => a + c.demand, 0));
    const pools = s.pools.map((p) => (p.available ? `${p.name}: серверы ${n1(p.serverPower)} кВт, охлаждение ${p.cooling > 0 ? `-${p.cooling}` : 'нет'}` : `${p.name}: недоступен`));
    input.push(`k=${k} ${s.label}: спрос ${demand} (${k === 0 ? 'факт' : 'прогноз'}), ввод ${s.supply} кВт; ${pools.join('; ')}`);
  });

  const ok = b.options.filter((o) => !o.rejected).sort((x, y) => y.total - x.total);
  const count = (why: BellmanOption['rejected']) => b.options.filter((o) => o.rejected === why).length;
  const steps = [
    `допустимо ${ok.length} из ${b.options.length} наборов режимов; отброшено по нагреву ${count('heat')}, по питанию ${count('power')}`,
    ...ok
      .slice(0, 5)
      .map((o) => `${modesText(cur, o.action)}: G ${usd(o.income)} - E ${usd(o.cost)} + V ${usd(o.next)} = ${usd(o.total)}`),
    ...b.options
      .filter((o) => o.rejected)
      .slice(-3)
      .map((o) => `нельзя ${modesText(cur, o.action)}: ${o.rejected === 'heat' ? `нагрев станет ${Math.max(...o.heatAfter)}` : `нужно ${n1(o.power)} кВт`}`),
    `состояний ${b.states}, проверено наборов ${b.checked}; симплекс-метод: решено задач ${plan.solved}, взято из памяти ${plan.reused}`,
  ];

  const greedy = ok.reduce((x, y) => (y.income - y.cost > x.income - x.cost + 1e-9 ? y : x), best);
  const solution = [
    ...b.path.map((o, k) => `k=${k}: ${modesText(stages[k], o.action)}, доход ${usd(o.income - o.cost)}, нагрев -> ${o.heatAfter.join('/')}`),
    `V = ${usd(b.value)} за ${b.path.length} инт. Исполняется k=0, затем план пересчитается`,
    greedy === best
      ? 'причина: этот набор лучший и сейчас, и с учётом продолжения'
      : `причина: ${modesText(cur, greedy.action)} сейчас выгоднее на ${usd(greedy.income - greedy.cost - best.income + best.cost)}, но продолжение хуже на ${usd(best.next - greedy.next)}`,
  ];

  return {
    algo: 'bellman',
    title: modesText(cur, best.action),
    input,
    steps,
    solution,
    checks: [
      { text: `питание ${n1(best.power)} / ${cur.supply} кВт`, active: cur.supply - best.power < 1e-6 },
      ...cur.pools.map((p, i) => ({
        text: `нагрев ${p.name} после интервала ${best.heatAfter[i]} / ${BALANCE.maxHeat}`,
        active: best.heatAfter[i] >= BALANCE.maxHeat,
      })),
    ],
  };
}

const ROW_NAME: Record<string, string> = { C: 'CPU', M: 'RAM', B: 'сеть', L: 'балансир' };

export function simplexLog(plan: Plan): AlgoLogDraft {
  const { flow } = plan;
  const { result, steps } = traceFlow(flow);
  const cName = (id: string) => flow.clients.find((c) => String(c.id) === id)?.name ?? id;
  const pName = (id: string) => flow.pools.find((p) => String(p.id) === id)?.name ?? id;
  const flowName = (key: string) => {
    const [, c, p] = key.split(':');
    return `${cName(c)}->${pName(p)}`;
  };
  const varName = (v: string) => {
    if (v.startsWith('x:')) return flowName(v);
    const [, kind, id] = v.split(':');
    return kind === 'D' ? `остаток спроса ${cName(id)}` : `запас ${ROW_NAME[kind]} ${pName(id)}`;
  };
  const flows = (x: Record<string, number>) =>
    Object.entries(x)
      .filter(([k, v]) => k.startsWith('x:') && v > 1e-6)
      .map(([k, v]) => `${flowName(k)} ${n1(v)}`)
      .join(', ') || 'нет';
  const zero = idlePenalty(flow);

  const input = flow.clients.map((c) => {
    const to = flow.links.filter(([id]) => id === c.id).map(([, p]) => pName(String(p)));
    return `${c.name}: D ${n1(c.demand)}, p $${c.price}, q $${c.penalty}, CPU/RAM/сеть ${c.cpu}/${c.ram}/${c.net}, пулы: ${to.join('+') || 'нет связи'}`;
  });
  if (input.length === 0) input.push('клиентов в этом интервале нет');
  for (const p of flow.pools) input.push(`пул ${p.name}: CPU ${n1(p.cpu)}, RAM ${n1(p.ram)}, сеть ${n1(p.net)}, балансир ${p.throughput}`);

  return {
    algo: 'simplex',
    title: `G ${usd(result.total)}, потоков ${Object.keys(result.x).length}`,
    input,
    steps: [
      `старт: базис из запасов, потоки нулевые, G = ${usd(-zero)}`,
      ...steps.map(
        (s) =>
          `${s.iteration}. входит ${varName(s.entering)}, выходит ${varName(s.leaving)}, шаг ${s.theta.toFixed(2)}, G = ${usd(-s.objective - zero)}; потоки: ${flows(s.values ?? {})}`,
      ),
      'улучшающих переменных больше нет: решение оптимально',
    ],
    solution: [
      ...flow.clients.map((c) => {
        const parts = flow.pools.map((p) => `${p.name} ${n1(result.x[flowKey(c.id, p.id)] ?? 0)}`);
        return `${c.name}: ${n1(result.served[c.id])} из ${n1(c.demand)} (${parts.join(', ')})`;
      }),
      `G = оплата ${usd(result.revenue)} - потери ${usd(result.penalty)} = ${usd(result.total)}, итераций ${result.iterations}`,
    ],
    checks: flowLimits(flow, result)
      .filter((l) => l.limit > 0)
      .map((l) => ({ text: `${l.label}: ${n1(l.used)} / ${n1(l.limit)}${l.active ? '' : `, свободно ${n1(l.limit - l.used)}`}`, active: l.active })),
  };
}
