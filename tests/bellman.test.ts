import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heatAfter, solveBellman, type BellmanInput, type PoolMode } from '../src/opt/bellman';

const modes: PoolMode[] = [
  { name: 'ожидание', cpu: 0, power: 0, heat: -1 },
  { name: 'обычный', cpu: 1, power: 1, heat: 1 },
  { name: 'турбо', cpu: 2, power: 3, heat: 2 },
];

test('Беллман учитывает будущий нагрев и предел питания', () => {
  const pool = { available: true, basePower: 0, serverPower: 1, cooling: 0 };
  const input: BellmanInput = {
    stages: [0, 1].map(() => ({ pools: [pool], supply: 2, powerPrice: 1, fixedCost: 0 })),
    heat: [0], maxHeat: 2, modes,
    income: (_stage, [mode]) => [0, 10, 50][mode],
  };
  const result = solveBellman(input);
  assert.deepEqual(result.path.map((step) => step.action), [[1], [1]]);
  assert.equal(result.value, 18);
  assert.equal(result.options.find((option) => option.action[0] === 2)?.rejected, 'power');
  assert.equal(heatAfter(0, { ...pool, cooling: 2 }, modes[1]), 0);
});
