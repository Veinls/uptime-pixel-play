import { BALANCE, PROFILES, SLOT_SEC } from '../config';
import { FlowSolver, type FlowClient } from '../opt/allocation';
import { busyTarget, copyInfra, poolSpec, projectBoundary, upkeepOf } from './infra';
import { makePlan, type StageData } from './planner';
import type { Simulation } from './Simulation';

export interface ClientForecast {
  id: number;
  name: string;
  demand: number;
  served: number;
  connected: boolean;
}

export function forecastNextInterval(sim: Simulation): ClientForecast[] {
  const nextSlot = sim.slot + 1;
  const day = Math.floor(nextSlot / BALANCE.slotsPerDay) + 1;
  if (day > BALANCE.runDays) return [];
  const daySlot = nextSlot % BALANCE.slotsPerDay;
  const infra = copyInfra(sim);
  const jobs = sim.jobs.map((j) => ({ ...j }));
  const ticksPerSlot = Math.round(SLOT_SEC / 0.1);
  const boundaryTick = (Math.floor(sim.ticks / ticksPerSlot) + 1) * ticksPerSlot;
  projectBoundary(infra, jobs, sim.ticks, boundaryTick);
  const eligible = sim.contracts.filter((c) => c.day === day || (day > sim.day && c.day === sim.day));
  const clients: FlowClient[] = eligible.map((c) => {
    const p = PROFILES[c.profile];
    const size = c.size * (c.day < day ? BALANCE.clientGrowth : 1);
    return { id: c.id, name: c.name, demand: size * BALANCE.dayCurve[daySlot], price: c.price, penalty: c.penalty, cpu: p.cpu, ram: p.ram, net: p.net };
  });
  const links: [number, number][] = sim.links.filter((l) => l.readyAt <= nextSlot && (l.closeAt === null || l.closeAt > nextSlot))
    .filter((l) => infra.pools.some((p) => p.id === l.pool) && eligible.some((c) => c.id === l.contract))
    .map((l) => [l.contract, l.pool]);
  const busy = busyTarget(jobs[0]);
  const stage: StageData = { label: 'следующий интервал', supply: infra.supply, upkeep: upkeepOf(infra), pools: infra.pools.map((p) => poolSpec(infra, p, busy)), clients, links };
  const nextHeat = infra.pools.map((p) => {
    const i = sim.plan.flow.pools.findIndex((current) => current.id === p.id);
    return i < 0 ? p.heat : sim.plan.bellman.path[0].heatAfter[i];
  });
  const result = makePlan([stage], nextHeat, new FlowSolver()).result;
  return clients.map((c) => ({ id: c.id, name: c.name, demand: c.demand, served: result.served[c.id] ?? 0, connected: links.some(([id]) => id === c.id) }));
}
