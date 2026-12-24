import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkConstraints, solve, type LinearProgram } from '../src/opt/simplex';
import { buildFlowLP, flowKey, flowLimits, FlowSolver, solveFlow, traceFlow, type FlowInput } from '../src/opt/allocation';
import { rng } from './util';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

describe('симплекс-метод: общий решатель', () => {
  test('задача с известным оптимумом (max 3x+5y, x≤4, 2y≤12, 3x+2y≤18 → x=2, y=6, 36)', () => {
    const lp: LinearProgram = {
      variables: ['x', 'y'],
      objective: { x: -3, y: -5 },
      constraints: [
        { name: 'a', coef: { x: 1 }, sense: '<=', rhs: 4 },
        { name: 'b', coef: { y: 2 }, sense: '<=', rhs: 12 },
        { name: 'c', coef: { x: 3, y: 2 }, sense: '<=', rhs: 18 },
      ],
    };
    const r = solve(lp);
    assert.equal(r.status, 'optimal');
    close(r.values.x, 2);
    close(r.values.y, 6);
    close(r.objective, -36);
  });

  test('первая фаза: ограничения ≥ и = (задача о рационе)', () => {

    const lp: LinearProgram = {
      variables: ['x', 'y'],
      objective: { x: 2, y: 3 },
      constraints: [
        { name: 'p', coef: { x: 1, y: 1 }, sense: '>=', rhs: 4 },
        { name: 'q', coef: { x: 1, y: 3 }, sense: '>=', rhs: 6 },
        { name: 'r', coef: { x: 1 }, sense: '<=', rhs: 3 },
      ],
    };
    const r = solve(lp);
    assert.equal(r.status, 'optimal');
    close(r.values.x, 3);
    close(r.values.y, 1);
    close(r.objective, 9);
    assert.ok(checkConstraints(lp, r.values).every((c) => c.ok));
  });

  test('отрицательная правая часть приводится к стандартной форме', () => {
    const lp: LinearProgram = {
      variables: ['x'],
      objective: { x: 1 },
      constraints: [{ name: 'neg', coef: { x: -1 }, sense: '<=', rhs: -5 }],
    };
    const r = solve(lp);
    assert.equal(r.status, 'optimal');
    close(r.values.x, 5);
  });

  test('недопустимая задача распознаётся первой фазой', () => {
    const lp: LinearProgram = {
      variables: ['x'],
      objective: { x: 1 },
      constraints: [
        { name: 'lo', coef: { x: 1 }, sense: '>=', rhs: 10 },
        { name: 'hi', coef: { x: 1 }, sense: '<=', rhs: 4 },
      ],
    };
    const r = solve(lp);
    assert.equal(r.status, 'infeasible');
    close(r.infeasibility, 6);
  });

  test('неограниченная задача', () => {
    const lp: LinearProgram = { variables: ['x'], objective: { x: -1 }, constraints: [{ name: 'c', coef: { x: -1 }, sense: '<=', rhs: 1 }] };
    assert.equal(solve(lp).status, 'unbounded');
  });

  test('вырожденная задача Била не зацикливается (переход на правило Бленда)', () => {

    const lp: LinearProgram = {
      variables: ['x4', 'x5', 'x6', 'x7'],
      objective: { x4: -0.75, x5: 150, x6: -0.02, x7: 6 },
      constraints: [
        { name: 'r1', coef: { x4: 0.25, x5: -60, x6: -0.04, x7: 9 }, sense: '<=', rhs: 0 },
        { name: 'r2', coef: { x4: 0.5, x5: -90, x6: -0.02, x7: 3 }, sense: '<=', rhs: 0 },
        { name: 'r3', coef: { x6: 1 }, sense: '<=', rhs: 1 },
      ],
    };
    const r = solve(lp);
    assert.equal(r.status, 'optimal');
    close(r.objective, -0.05);
  });
});

const gdd = (cpu: number, ram: number, web = 10, compute = 10): FlowInput => ({
  clients: [
    { id: 1, name: 'веб', demand: web, price: 30, penalty: 0, cpu: 2, ram: 4, net: 0 },
    { id: 2, name: 'выч', demand: compute, price: 90, penalty: 0, cpu: 8, ram: 2, net: 0 },
  ],
  pools: [{ id: 1, name: 'A', cpu, ram, net: 1000, throughput: 1000 }],
  links: [
    [1, 1],
    [2, 1],
  ],
});

describe('распределение запросов: примеры', () => {
  const cases: [string, FlowInput, number, number, number][] = [
    ['до модернизации', gdd(46, 22), 3, 5, 540],
    ['+14 CPU', gdd(60, 22), 2, 7, 690],
    ['+14 RAM', gdd(46, 36), 7, 4, 570],
  ];
  for (const [name, inp, web, compute, income] of cases) {
    test(`${name}: веб ${web}, вычисления ${compute}, доход ${income}`, () => {
      const r = solveFlow(inp);
      close(r.served[1], web);
      close(r.served[2], compute);
      close(r.total, income);
    });
  }

  test('журнал: начинаем с нуля, цель не убывает, последний шаг совпадает с решением', () => {
    const { result, steps } = traceFlow(gdd(46, 22));
    assert.ok(steps.length >= 2);
    let last = 0;
    for (const s of steps) {
      assert.ok(-s.objective >= last - 1e-9);
      last = -s.objective;
    }
    close(steps.at(-1)!.values![flowKey(1, 1)], result.served[1]);
    const active = flowLimits(gdd(46, 22), result).filter((l) => l.active).map((l) => l.kind);
    assert.deepEqual(active, ['cpu', 'ram']);
  });
});

describe('распределение запросов: ограничения игры', () => {
  const two = (links: [number, number][]): FlowInput => ({
    clients: [{ id: 1, name: 'видео', demand: 10, price: 5, penalty: 2, cpu: 1, ram: 1, net: 6 }],
    pools: [
      { id: 1, name: 'A', cpu: 100, ram: 100, net: 24, throughput: 50 },
      { id: 2, name: 'B', cpu: 100, ram: 100, net: 100, throughput: 3 },
    ],
    links,
  });

  test('без подключения поток не идёт, а потери равны q·D', () => {
    const r = solveFlow(two([]));
    close(r.served[1], 0);
    close(r.total, -20);
  });

  test('поток ограничен сетью одного пула и балансировщиком другого', () => {
    close(solveFlow(two([[1, 1]])).served[1], 4);
    close(solveFlow(two([[1, 2]])).served[1], 3);
    const both = solveFlow(two([[1, 1], [1, 2]]));
    close(both.served[1], 7);
    close(both.total, 7 * 5 - 3 * 2);
  });

  test('простаивающий пул запросов не получает', () => {
    const inp = two([[1, 1], [1, 2]]);
    inp.pools[0].cpu = 0;
    const r = solveFlow(inp);
    assert.equal(r.x[flowKey(1, 1)], undefined);
    close(r.served[1], 3);
  });

  test('случайные задачи: решение допустимо, а двойственные оценки подтверждают оптимум', () => {
    const rand = rng(7);
    for (let n = 0; n < 300; n++) {
      const inp: FlowInput = {
        clients: Array.from({ length: 1 + Math.floor(rand() * 6) }, (_, i) => ({
          id: i + 1, name: `c${i}`, demand: rand() * 12, price: 1 + rand() * 15, penalty: rand() * 5,
          cpu: 1 + rand() * 8, ram: 1 + rand() * 5, net: 1 + rand() * 6,
        })),
        pools: [1, 2].map((id) => ({ id, name: `p${id}`, cpu: rand() * 120, ram: rand() * 100, net: rand() * 80, throughput: 1 + rand() * 30 })),
        links: [],
      };
      for (const c of inp.clients) for (const p of inp.pools) if (rand() < 0.7) inp.links.push([c.id, p.id]);
      const lp = buildFlowLP(inp);
      const r = solve(lp);
      assert.equal(r.status, 'optimal');
      assert.ok(checkConstraints(lp, r.values).every((c) => c.ok));
      assert.ok(Object.values(r.values).every((v) => v >= -1e-9));

      const dual: LinearProgram = {
        variables: lp.constraints.map((c) => c.name),
        objective: Object.fromEntries(lp.constraints.map((c) => [c.name, c.rhs])),
        constraints: lp.variables.map((v) => ({
          name: v,
          coef: Object.fromEntries(lp.constraints.filter((c) => c.coef[v] !== undefined).map((c) => [c.name, c.coef[v]])),
          sense: '>=' as const,
          rhs: -lp.objective[v],
        })),
      };
      const d = solve(dual);
      assert.equal(d.status, 'optimal');
      close(d.objective, -r.objective, 1e-5);
    }
  });

  test('решатель помнит уже решённые задачи', () => {
    const s = new FlowSolver();
    const a = s.solve(gdd(46, 22));
    const b = s.solve(gdd(46, 22));
    assert.equal(a, b);
    assert.deepEqual([s.solved, s.reused], [1, 1]);
  });
});
