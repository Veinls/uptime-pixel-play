import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim/Simulation';

test('монтаж сервера занимает три секунды и списывает стоимость сразу', () => {
  const sim = new Simulation({ rack: { x: 0, y: 0 }, cooler: { x: 100, y: 0 } });
  const before = sim.money;
  assert.equal(sim.orderServer('basic', 0, 2), null);
  assert.equal(sim.money, before - 120);
  assert.equal(sim.racks[0].slots[2]?.online, false);
  sim.step(2.9);
  assert.equal(sim.racks[0].slots[2]?.online, false);
  sim.step(0.2);
  assert.equal(sim.racks[0].slots[2]?.online, true);
});

test('демонтаж возвращает деньги после завершения работы', () => {
  const sim = new Simulation({ rack: { x: 0, y: 0 }, cooler: { x: 100, y: 0 } });
  const server = sim.racks[0].slots[1]!;
  const before = sim.money;
  assert.equal(sim.orderRemove(server.id), null);
  assert.equal(sim.money, before);
  sim.step(3.1);
  assert.equal(sim.racks[0].slots[1], null);
  assert.equal(sim.money, before + 60);
});

test('ремонт и последующий монтаж выполняются по очереди', () => {
  const sim = new Simulation({ rack: { x: 0, y: 0 }, cooler: { x: 100, y: 0 } });
  const server = sim.racks[0].slots[1]!;
  server.broken = true;
  server.wear = 100;
  assert.equal(sim.orderRepair(server.id), null);
  assert.equal(sim.orderServer('basic', 0, 2), null);
  sim.step(3.1);
  assert.equal(server.broken, false);
  assert.equal(sim.racks[0].slots[2]?.online, false);
  sim.step(3.1);
  assert.equal(sim.racks[0].slots[2]?.online, true);
});
