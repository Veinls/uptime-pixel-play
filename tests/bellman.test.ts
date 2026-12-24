import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { FlowSolver, type FlowInput } from '../src/opt/allocation';
import { heatAfter, solveBellman, stagePower, type BellmanInput, type PoolMode } from '../src/opt/bellman';
import { rng } from './util';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

const MODES: PoolMode[] = [
  { name: 'ожидание', cpu: 0, power: 0, heat: -2 },
  { name: 'эконом', cpu: 18, power: 5, heat: -1 },
  { name: 'обычный', cpu: 32, power: 10, heat: 1 },
  { name: 'турбо', cpu: 46, power: 30, heat: 2 },
];

function example(demands: [number, number][], cooling = 0): BellmanInput {
  const flow = new FlowSolver();
  return {
    stages: demands.map(() => ({ pools: [{ available: true, basePower: 0, serverPower: 1, cooling }], supply: 100, powerPrice: 1, fixedCost: 0 })),
    heat: [0],
    maxHeat: 3,
    modes: MODES,
    income: (k, [m]) => {
      const inp: FlowInput = {
        clients: [
          { id: 1, name: 'веб', demand: demands[k][0], price: 30, penalty: 0, cpu: 2, ram: 4, net: 0 },
          { id: 2, name: 'выч', demand: demands[k][1], price: 90, penalty: 0, cpu: 8, ram: 2, net: 0 },
        ],
        pools: [{ id: 1, name: 'A', cpu: MODES[m].cpu, ram: MODES[m].cpu > 0 ? 22 : 0, net: 1e3, throughput: 1e3 }],
        links: [[1, 1], [2, 1]],
      };
      return flow.solve(inp).total;
    },
  };
}

describe('Беллман: пример', () => {
  test('таблица доходов по режимам до пика и на пике', () => {
    const inp = example([[2, 4], [10, 10]]);
    const net = (k: number, m: number) => inp.income(k, [m]) - MODES[m].power;
    [212.5, 365, 390].forEach((v, i) => close(net(0, i + 1), v));
    [235, 380, 510].forEach((v, i) => close(net(1, i + 1), v));
  });

  test('перед пиком выбирает «обычный → турбо» (875), хотя турбо сейчас выгоднее', () => {
    const p = solveBellman(example([[2, 4], [10, 10]]));
    assert.deepEqual(p.path.map((o) => o.action[0]), [2, 3]);
    close(p.value, 875);
    const turbo = p.options.find((o) => o.action[0] === 3)!;
    close(turbo.total, 770);
  });

  test('с охлаждением «турбо → турбо» допустимо и приносит 900', () => {
    const p = solveBellman(example([[2, 4], [10, 10]], 1));
    assert.deepEqual(p.path.map((o) => o.action[0]), [3, 3]);
    close(p.value, 900);
  });

  test('без пика впереди выбирает «турбо → экономичный» (550)', () => {
    const p = solveBellman(example([[2, 4], [10, 0]]));
    assert.deepEqual(p.path.map((o) => o.action[0]), [3, 1]);
    close(p.value, 550);
  });
});

function brute(inp: BellmanInput): number {
  const n = inp.heat.length;
  const all = Array.from({ length: inp.modes.length ** n }, (_, i) =>
    Array.from({ length: n }, (_, j) => Math.floor(i / inp.modes.length ** j) % inp.modes.length),
  );
  const walk = (k: number, heat: number[]): number => {
    if (k === inp.stages.length) return 0;
    const st = inp.stages[k];
    let best = -Infinity;
    for (const a of all) {
      if (st.pools.some((p, i) => !p.available && a[i] !== 0)) continue;
      const power = stagePower(st, a, inp.modes);
      if (power > st.supply + 1e-9) continue;
      const h = heat.map((v, i) => heatAfter(v, st.pools[i], inp.modes[a[i]]));
      if (h.some((v) => v > inp.maxHeat)) continue;
      best = Math.max(best, inp.income(k, a) - power * st.powerPrice - st.fixedCost + walk(k + 1, h));
    }
    return best;
  };
  return walk(0, inp.heat);
}

describe('Беллман: два пула, три интервала', () => {
  test('совпадает с полным перебором (4 уровня нагрева, общий лимит питания, работы по расписанию)', () => {
    const rand = rng(11);
    const modes: PoolMode[] = [
      { name: '0', cpu: 0, power: 0.2, heat: -2 },
      { name: '1', cpu: 0.55, power: 0.5, heat: -1 },
      { name: '2', cpu: 1, power: 1, heat: 1 },
      { name: '3', cpu: 1.4, power: 1.8, heat: 2 },
    ];
    for (let n = 0; n < 60; n++) {
      const flow = new FlowSolver();
      const specs = [0, 1, 2].map(() =>
        [1, 2].map((id) => ({ id, cpu: 10 + rand() * 80, ram: 10 + rand() * 60, net: 10 + rand() * 60, power: 1 + rand() * 5, available: rand() > 0.15 })),
      );
      const demand = [0, 1, 2].map(() => [1, 2, 3].map(() => rand() * 10));
      const inp: BellmanInput = {
        stages: specs.map((ps) => ({
          pools: ps.map((p) => ({ available: p.available, basePower: 0.5, serverPower: p.power, cooling: Math.floor(rand() * 3) })),
          supply: 5 + rand() * 10,
          powerPrice: 2,
          fixedCost: 3,
        })),
        heat: [Math.floor(rand() * 4), Math.floor(rand() * 4)],
        maxHeat: 3,
        modes,
        income: (k, a) =>
          flow.solve({
            clients: demand[k].map((d, i) => ({ id: i + 1, name: `${i}`, demand: d, price: [5, 14, 9][i], penalty: 2, cpu: [2, 8, 2][i], ram: [4, 2, 2][i], net: [1, 1, 6][i] })),
            pools: specs[k].map((p, j) => ({
              id: p.id, name: `${j}`, cpu: p.cpu * modes[a[j]].cpu, ram: a[j] ? p.ram : 0, net: a[j] ? p.net : 0, throughput: 20,
            })),
            links: [[1, 1], [2, 1], [2, 2], [3, 2]],
          }).total,
      };
      const p = solveBellman(inp);
      close(p.value, brute(inp), 1e-6);
      close(p.path.reduce((s, o) => s + o.income - o.cost, 0), p.value, 1e-6);
      assert.ok(p.states <= 1 + 2 * 16);
    }
  });
});
