import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BALANCE, MODES, PROFILES, SERVER_TYPES } from '../src/config';
import { checkConstraints } from '../src/opt/simplex';
import { buildFlowLP } from '../src/opt/allocation';
import { Simulation } from '../src/sim/Simulation';
import { forecastNextInterval } from '../src/sim/forecast';
import { projectInfra } from '../src/sim/infra';
import { explainPoolMode } from '../src/sim/planner';

const START = { rack: { x: 285, y: 270 }, cooler: { x: 375, y: 270 } };
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const slotTicks = (BALANCE.dayLengthSec / BALANCE.slotsPerDay) * 10;

function nextSlot(sim: Simulation, n = 1) {
  for (let i = 0; i < n; i++) {
    const { slot } = sim;
    for (let t = 0; t <= slotTicks && sim.slot === slot && !sim.gameOver; t++) sim.step(0.1000001);
  }
}
const newSim = (seed = 1) => new Simulation(START, seed);

function play(sim: Simulation, onSlot?: (sim: Simulation) => void, thrifty = false) {
  while (!sim.gameOver) {
    for (const o of [...sim.offers]) if (sim.contracts.length < sim.pools.length * BALANCE.lbPorts) sim.acceptOffer(o.id);
    for (const c of sim.contracts) {
      if (sim.links.some((l) => l.contract === c.id)) continue;
      const pool = [...sim.pools].sort((a, b) => sim.portsUsed(a.id) - sim.portsUsed(b.id))[0];
      sim.connect(c.id, pool.id);
    }
    for (const r of sim.racks) for (const s of r.slots) if (s && (s.broken || s.wear > 80)) sim.orderRepair(s.id);
    if (sim.jobs.length < 2 && sim.money > 600 && !(thrifty && sim.demandTotal - sim.servedTotal < 0.1)) {
      const free = sim.racks.findIndex((r) => r.slots.includes(null));
      const power = sim.pools.reduce((a, p) => a + sim.spec(p).serverPower, 0);
      if (sim.day >= 3 && sim.racks.length < 2) sim.orderRack({ x: 480, y: 270 });
      else if (sim.racks.length === 2 && !sim.racks[1].slots.some((s) => s?.type === 'lb')) sim.orderServer('lb', 1, sim.racks[1].slots.indexOf(null));
      else if (power * 1.8 > sim.plannedSupply - 3) sim.orderSupply();
      else if (!thrifty && sim.coolers.length * BALANCE.coolerPower < power) sim.orderCooler({ x: 440, y: 270 });
      else if (free >= 0) sim.orderServer(thrifty ? 'basic' : 'pro', free, sim.racks[free].slots.indexOf(null));
    }
    onSlot?.(sim);
    nextSlot(sim);
  }
  return sim;
}

describe('время', () => {
  test('день — 90 секунд и шесть интервалов по 15; мир меняется только на границах', () => {
    const sim = newSim();
    const { money } = sim;
    for (let i = 0; i < slotTicks - 1; i++) sim.step(0.1000001);
    assert.equal(sim.slot, 0);
    assert.equal(sim.money, money);
    sim.step(0.1000001);
    assert.equal(sim.slot, 1);
    assert.notEqual(sim.money, money);
    nextSlot(sim, 5);
    assert.equal(sim.day, 2);
    close(sim.time, 90, 1e-6);
  });

  test('на паузе время стоит, а планировать можно', () => {
    const sim = newSim();
    sim.step(0);
    assert.equal(sim.orderServer('basic', 0, 2), null);
    assert.equal(sim.ticks, 0);
    assert.equal(sim.jobs.length, 1);
  });
});

describe('решения алгоритмов исполняются в мире', () => {
  test('режимы, деньги, нагрев и обслуженные запросы соответствуют плану на каждом интервале всей игры', () => {
    let slots = 0;
    let turbo = 0;
    let foresight = 0;
    for (const seed of [1, 2, 3, 4]) {
      const sim = newSim(seed);
      play(sim, () => {
        slots++;
        const best = sim.plan.bellman.path[0];
        if (best.action.includes(3)) turbo++;
        if (sim.plan.bellman.options.some((o) => !o.rejected && o.income - o.cost > best.income - best.cost + 1e-6)) foresight++;

        sim.plan.flow.pools.forEach((p, i) => {
          const pool = sim.pools.find((k) => k.id === p.id);
          if (pool) assert.equal(pool.mode, best.action[i]);
        });
        assert.ok(best.power <= sim.supply + 1e-9);
        assert.ok(best.heatAfter.every((h) => h >= 0 && h <= BALANCE.maxHeat));

        close(best.income, sim.plan.result.total);
        assert.ok(checkConstraints(buildFlowLP(sim.plan.flow), sim.plan.result.x).every((c) => c.ok));

        for (const c of sim.contracts) for (const p of sim.pools) if (sim.linkState(c.id, p.id) === 'pending') assert.equal(sim.flow(c.id, p.id), 0);

        const copy = Simulation.fromState(sim.toState())!;
        const { money, day, rent } = copy;
        const net = best.income - best.cost;
        const free = copy.jobs[0]?.kind.startsWith('remove') !== true;
        nextSlot(copy);
        if (free) close(copy.money, money + net - (copy.day !== day || copy.gameOver ? (copy.bankrupt ? 0 : rent) : 0), 1e-6);
        copy.pools.forEach((p) => {
          const i = sim.plan.flow.pools.findIndex((k) => k.id === p.id);
          if (i >= 0) assert.equal(p.heat, best.heatAfter[i]);
        });
      }, seed > 2);
    }
    assert.ok(slots > 100);
    assert.ok(turbo > 0, 'турбо должно встречаться');
    assert.ok(foresight > 0, 'хотя бы раз план должен жертвовать текущим доходом ради будущего');
  });

  test('сломанный сервер выпадает из ресурсов, после ремонта возвращается', () => {
    const sim = newSim();
    const s = sim.racks[0].slots[1]!;
    s.broken = true;
    s.wear = 100;
    nextSlot(sim);
    assert.equal(sim.servedTotal, 0);
    assert.equal(sim.pools[0].mode, 0);
    assert.equal(sim.orderRepair(s.id), null);
    assert.equal(sim.orderRepair(s.id), 'busy');
    assert.ok(sim.isBusy(s.id));
    sim.step(2.9);
    assert.ok(s.broken);
    sim.step(0.2);
    assert.ok(!s.broken && s.wear < 1);
    nextSlot(sim);
    assert.ok(sim.servedTotal > 0);
  });

  test('Беллман знает расписание: сервер из очереди виден на следующих этапах', () => {
    const sim = newSim();
    sim.orderServer('pro', 0, 2);
    nextSlot(sim);
    const input = sim.algoLog.find((e) => e.algo === 'bellman')!.input;
    assert.match(input[1], /серверы 4\.0 кВт/);
    assert.match(input[2], /серверы 4\.0 кВт/);
  });
});

describe('работы', () => {
  test('монтаж занимает 3 секунды, работы выполняются по очереди', () => {
    const sim = newSim();
    sim.money = 5000;
    sim.orderServer('basic', 0, 2);
    sim.orderServer('basic', 0, 3);
    assert.deepEqual(sim.jobs.map((j) => j.started), [true, false]);
    sim.step(2.9);
    assert.equal(sim.spec(sim.pools[0]).servers, 1);
    sim.step(0.2);
    assert.equal(sim.spec(sim.pools[0]).servers, 2);
    assert.equal(sim.jobs.length, 1);
    sim.step(3);
    assert.equal(sim.spec(sim.pools[0]).servers, 3);
    assert.equal(sim.jobs.length, 0);
  });

  test('продажа оборудования завершается через 3 секунды', () => {
    const sim = newSim();
    const server = sim.racks[0].slots[1]!;
    const money = sim.money;
    const refund = sim.sellPrice(server);
    assert.equal(sim.orderRemove(server.id), null);
    sim.step(2.9);
    assert.equal(sim.racks[0].slots[1]?.id, server.id);
    assert.equal(sim.money, money);
    sim.step(0.2);
    assert.equal(sim.racks[0].slots[1], null);
    close(sim.money, money + refund);
    nextSlot(sim);
    assert.equal(sim.servedTotal, 0);
  });

  test('обслуживание и расширение питания занимают по 3 секунды', () => {
    const sim = newSim();
    const server = sim.racks[0].slots[1]!;
    server.wear = 30;
    assert.equal(sim.orderRepair(server.id), null);
    assert.equal(sim.orderSupply(), null);
    const initialSupply = sim.supply;
    sim.step(2.9);
    assert.equal(server.wear, 30);
    assert.equal(sim.supply, initialSupply);
    sim.step(0.2);
    assert.equal(server.wear, 0);
    assert.equal(sim.supply, initialSupply);
    sim.step(3);
    assert.equal(sim.supply, initialSupply + BALANCE.supplyStep);
  });

  test('работа после монтажа, завершённого на границе, не завершается сразу', () => {
    const sim = newSim();
    sim.money = 5000;
    sim.step(12);
    assert.equal(sim.orderServer('basic', 0, 2), null);
    assert.equal(sim.orderSupply(), null);
    const supply = sim.supply;
    nextSlot(sim);
    assert.equal(sim.racks[0].slots[2]?.online, true);
    assert.equal(sim.supply, supply);
    nextSlot(sim);
    assert.equal(sim.supply, supply + BALANCE.supplyStep);
  });

  test('продажа стойки за 3 секунды возвращает деньги и уменьшает аренду', () => {
    const sim = newSim();
    const first = sim.racks[0];
    assert.equal(sim.orderRemoveRack(first.id), 'rack-not-empty');
    assert.equal(sim.orderRack({ x: 480, y: 270 }), null);
    sim.step(3.1);
    const rack = sim.racks[1];
    const rent = sim.rent;
    const balance = sim.money;
    assert.equal(sim.orderRemoveRack(rack.id), null);
    assert.equal(sim.orderServer('basic', 1, 0), 'busy');
    sim.step(2.9);
    assert.equal(sim.racks.length, 2);
    sim.step(0.2);
    assert.equal(sim.racks.length, 1);
    close(sim.money, balance + Math.round(BALANCE.rackCost * BALANCE.sellRefund));
    assert.equal(sim.rent, rent - BALANCE.rentPerRack);
    const replay = Simulation.replay(sim.replayData());
    close(replay.money, sim.money);
    assert.equal(replay.racks.length, 1);
  });

  test('демонтаж балансировщика занимает 3 секунды, расчёт меняется на границе', () => {
    const sim = newSim();
    const pool = sim.pools[0];
    const before = sim.servedTotal;
    assert.ok(before > 0);
    assert.equal(sim.orderRemove(pool.id), null);
    sim.step(2.9);
    assert.equal(sim.pools.length, 1);
    sim.step(0.2);
    assert.equal(sim.pools.length, 0);
    assert.equal(sim.links.length, 0);
    assert.equal(sim.servedTotal, before);
    nextSlot(sim);
    assert.equal(sim.servedTotal, 0);
  });

  test('прогноз очереди учитывает несколько быстрых работ до границы', () => {
    const sim = newSim();
    sim.money = 5000;
    for (const slot of [2, 3, 4, 5]) assert.equal(sim.orderServer('basic', 0, slot), null);
    const predicted = projectInfra(sim, sim.jobs, 2, sim.ticks)[1].infra;
    nextSlot(sim);
    assert.deepEqual(predicted.racks[0].slots.map((s) => s?.online ?? null), sim.racks[0].slots.map((s) => s?.online ?? null));
    assert.equal(sim.jobs.length, 0);
  });

  test('полная стойка и очередь корректно завершают последовательные работы', () => {
    const sim = newSim();
    sim.money = 100000;
    sim.supply = 41;
    for (const slot of [2, 3, 4, 5]) assert.equal(sim.orderServer('basic', 0, slot), null);
    assert.equal(sim.orderCooler({ x: 230, y: 270 }), null);
    assert.equal(sim.orderCooler({ x: 430, y: 270 }), null);
    assert.equal(sim.jobs.length, BALANCE.maxJobs);
    assert.equal(sim.orderRack({ x: 480, y: 270 }), 'queue');
    assert.equal(sim.orderRemoveRack(sim.racks[0].id), 'rack-not-empty');
    sim.step(19);
    assert.equal(sim.jobs.length, 0);
    assert.equal(sim.racks[0].slots.filter(Boolean).length, BALANCE.rackSlots);
    assert.equal(sim.coolers.length, 3);
  });

  test('второй балансировщик создаёт независимый пул, третий не положен', () => {
    const sim = newSim();
    sim.money = 5000;
    assert.equal(sim.orderRack({ x: 480, y: 270 }), null);
    assert.equal(sim.orderServer('lb', 0, 2), 'occupied');
    assert.equal(sim.orderServer('lb', 1, 0), null);
    assert.equal(sim.orderServer('basic', 1, 1), null);
    nextSlot(sim, 4);
    assert.deepEqual(sim.pools.map((p) => p.name), ['A', 'B']);
    assert.equal(sim.rackPool(1)!.name, 'B');
    assert.equal(sim.spec(sim.pools[1]).servers, 1);
    assert.equal(sim.orderRack({ x: 400, y: 440 }), null);
    assert.equal(sim.orderServer('lb', 2, 0), 'pools');
  });

  test('покупки ограничены деньгами и питанием, демонтаж возвращает половину цены', () => {
    const sim = newSim();
    sim.money = 100;
    assert.equal(sim.orderServer('basic', 0, 2), 'money');
    sim.money = 5000;
    sim.supply = 1.3;
    assert.equal(sim.orderServer('pro', 0, 2), 'power');
    assert.equal(sim.orderSupply(), null);
    assert.equal(sim.orderServer('pro', 0, 2), null);
    nextSlot(sim, 3);
    const pro = sim.racks[0].slots[2]!;
    assert.equal(sim.sellPrice(pro), SERVER_TYPES.pro.cost / 2);
    sim.orderRemove(pro.id);
    nextSlot(sim, 2);
    assert.equal(sim.racks[0].slots[2], null);
  });

  test('охлаждение уменьшает нагрев пула; одного кондиционера не хватает на мощный пул', () => {
    const sim = newSim();
    sim.money = 5000;
    assert.equal(sim.spec(sim.pools[0]).cooling, 1);
    sim.orderServer('pro', 0, 2);
    sim.orderServer('pro', 0, 3);
    nextSlot(sim, 3);
    assert.equal(sim.spec(sim.pools[0]).cooling, 0);
    sim.orderCooler({ x: 230, y: 270 });
    nextSlot(sim, 2);
    assert.equal(sim.spec(sim.pools[0]).cooling, 1);
  });
});

describe('подключения и контракты', () => {
  test('канал занимает порт и настраивается полный интервал', () => {
    const sim = newSim();
    const pool = sim.pools[0].id;
    const o = sim.offers[0];
    sim.acceptOffer(o.id);
    assert.equal(sim.connect(o.id, pool), null);
    assert.equal(sim.portsUsed(pool), 2);
    nextSlot(sim);
    assert.equal(sim.linkState(o.id, pool), 'pending');
    nextSlot(sim);
    assert.equal(sim.linkState(o.id, pool), 'active');
    assert.equal(sim.flow(o.id, pool), 0);
    nextSlot(sim, 4);
    assert.ok(sim.flow(o.id, pool) > 0);
  });

  test('отключённый канал дорабатывает интервал, портов не больше лимита', () => {
    const sim = newSim();
    const pool = sim.pools[0].id;
    const c = sim.contracts[0];
    assert.equal(sim.disconnect(c.id, pool), null);
    assert.equal(sim.portsUsed(pool), 1);
    nextSlot(sim);
    assert.equal(sim.portsUsed(pool), 0);
    assert.equal(sim.servedTotal, 0);
    sim.links = [101, 102, 103, 104].map((contract) => ({ contract, pool, readyAt: 0, closeAt: null }));
    assert.equal(sim.connect(c.id, pool), 'Нет свободных портов');
  });

  test('клиент продлевает договор при нужной доле и уходит при меньшей', () => {
    const good = newSim();
    const size = good.contracts[0].size;
    nextSlot(good, 6);
    assert.equal(good.contracts[0].renewals, 1);
    close(good.contracts[0].size, size * BALANCE.clientGrowth);

    const bad = newSim();
    bad.disconnect(bad.contracts[0].id, bad.pools[0].id);
    nextSlot(bad, 6);
    assert.equal(bad.contracts.length, 0);
    assert.equal(bad.lost, 1);
    assert.equal(bad.links.length, 0);
  });

  test('при нулевом спросе нарушение не фиксируется', () => {
    const sim = newSim();
    sim.contracts[0].size = 0;
    sim.demandNow = { [sim.contracts[0].id]: 0 };
    nextSlot(sim, 6);
    assert.equal(sim.contracts.length, 1);
  });

  test('вечером спрос выше, чем ночью; три профиля нагружают разные ресурсы', () => {
    assert.ok(Math.max(...BALANCE.dayCurve.slice(2, 4)) > 2 * Math.max(...BALANCE.dayCurve.slice(4)));
    const { web, compute, video } = PROFILES;
    assert.ok(web.ram > web.cpu && web.ram > web.net);
    assert.ok(compute.cpu > compute.ram && compute.cpu > compute.net);
    assert.ok(video.net > video.cpu && video.net > video.ram);
  });
});

describe('экономика', () => {
  test('стартовый клиент покрывает первый день и оставляет небольшой доход', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const sim = newSim(seed);
      nextSlot(sim, BALANCE.slotsPerDay);
      assert.equal(sim.bankrupt, false);
      assert.ok(sim.money > BALANCE.startMoney, `seed ${seed}: ${sim.money}`);
    }
  });

  test('неподключённые принятые контракты могут привести к банкротству', () => {
    const sim = newSim(1);
    while (!sim.gameOver) {
      for (const offer of [...sim.offers]) sim.acceptOffer(offer.id);
      nextSlot(sim);
    }
    assert.equal(sim.bankrupt, true);
  });
});

describe('конец игры', () => {
  test('не хватило денег на аренду — банкротство', () => {
    const sim = newSim();
    sim.money = -500;
    nextSlot(sim, 6);
    assert.ok(sim.gameOver && sim.bankrupt && !sim.victory);
  });

  test('без развития игру можно пройти, но не выиграть: стартового пула финальному клиенту мало', () => {
    const sim = newSim();
    while (!sim.gameOver) {
      const f = sim.offers.find((o) => o.final);
      if (f) {
        sim.acceptOffer(f.id);
        sim.connect(f.id, sim.pools[0].id);
      }
      nextSlot(sim);
    }
    assert.ok(sim.finished && !sim.victory);
    assert.equal(sim.day, BALANCE.runDays);
  });

  test('победа: финальный клиент обслужен, продлил договор, баланс положительный', () => {
    const sim = newSim();
    while (!sim.gameOver) {
      const f = sim.offers.find((o) => o.final);
      if (f) {
        sim.acceptOffer(f.id);
        sim.connect(f.id, sim.pools[0].id);
        sim.money += 5000;
        sim.orderSupply();
        sim.orderSupply();
        for (const slot of [2, 3, 4]) sim.orderServer('pro', 0, slot);
        sim.orderCooler({ x: 230, y: 270 });
      }
      nextSlot(sim);
    }
    assert.ok(sim.victory);
    assert.equal(sim.result().victory, true);
  });
});

describe('сохранение и переигровка', () => {
  test('забег по записи повторяется точь-в-точь', () => {
    const sim = play(newSim(77));
    const again = Simulation.replay(sim.replayData());
    assert.deepEqual(again.result(), sim.result());
    assert.equal(again.money, sim.money);
  });

  test('сохранение посреди интервала не меняет дальнейшую игру', () => {
    const sim = newSim(5);
    sim.acceptOffer(sim.offers[0].id);
    sim.connect(sim.contracts[1].id, sim.pools[0].id);
    nextSlot(sim, 7);
    for (let i = 0; i < 40; i++) sim.step(0.1);
    sim.orderServer('pro', 0, 3);
    const loaded = Simulation.fromState(JSON.parse(JSON.stringify(sim.toState())))!;
    assert.deepEqual(loaded.plan.result, sim.plan.result);
    nextSlot(sim, 9);
    nextSlot(loaded, 9);
    assert.equal(loaded.money, sim.money);
    assert.deepEqual(loaded.pools, sim.pools);
    assert.equal(Simulation.fromState({ version: 3 }), null);
  });
});

describe('журнал', () => {
  test('на каждый интервал — запись Беллмана и симплекса с входом, ходом, ограничениями и фактом', () => {
    const sim = newSim();
    nextSlot(sim, 2);
    const slot0 = sim.algoLog.filter((e) => e.day === 1 && e.slot === 1);
    assert.deepEqual(slot0.map((e) => e.algo).sort(), ['bellman', 'simplex']);
    for (const e of slot0) for (const part of [e.input, e.steps, e.solution, e.checks, e.fact]) assert.ok(part.length > 0);
    assert.ok(slot0.some((e) => e.checks.some((c) => c.active)));
    assert.equal(sim.plan.bellman.options.length, MODES.length);
  });
});

describe('прогноз клиентов', () => {
  test('прогноз использует доступные подключения и не меняет состояние', () => {
    const sim = newSim(11);
    const offer = sim.offers[0];
    sim.acceptOffer(offer.id);
    const next = sim.contracts.find((c) => c.id === offer.id)!;
    const before = sim.toState();
    const forecast = forecastNextInterval(sim);
    assert.deepEqual(sim.toState(), before);
    const first = forecast.find((c) => c.id === sim.contracts[0].id)!;
    assert.ok(first.connected && first.demand > 0 && first.served > 0);
    assert.equal(forecast.some((c) => c.id === next.id), false);
    const reason = explainPoolMode(sim.plan, sim.pools[0].id);
    assert.match(reason, /Выбран/);
    assert.match(reason, /нагрев/);
  });
  test('прогноз учитывает конкуренцию клиентов за ресурсы пула', () => {
    const sim = newSim(19);
    const offer = sim.offers[0];
    sim.acceptOffer(offer.id);
    const client = sim.contracts.find((c) => c.id === offer.id)!;
    client.day = sim.day;
    client.size = 20;
    assert.equal(sim.connect(client.id, sim.pools[0].id), null);
    sim.links.find((l) => l.contract === client.id)!.readyAt = sim.slot + 1;
    const state = sim.toState();
    const results = forecastNextInterval(sim);
    assert.deepEqual(sim.toState(), state);
    const active = results.filter((c) => c.connected);
    assert.equal(active.length, 2);
    assert.ok(active.some((c) => c.served + 0.01 < c.demand));
    assert.ok(active.every((c) => c.served >= 0 && c.served <= c.demand + 1e-8));
  });

  test('прогноз не обслуживает неподключённый контракт следующего дня', () => {
    const sim = newSim(12);
    const offer = sim.offers[0];
    sim.acceptOffer(offer.id);
    nextSlot(sim, 5);
    const forecast = forecastNextInterval(sim);
    const client = forecast.find((c) => c.id === offer.id)!;
    assert.ok(client.demand > 0);
    assert.equal(client.connected, false);
    assert.equal(client.served, 0);
  });
});
