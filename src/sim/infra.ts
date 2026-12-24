import { BALANCE, SERVER_TYPES, SLOT_SEC, type ServerTypeId } from '../config';

export interface Pos {
  x: number;
  y: number;
}

export interface Server {
  id: number;
  type: ServerTypeId;

  online: boolean;
  broken: boolean;

  wear: number;

  fragility: number;
}

export interface Rack {
  id: number;
  pos: Pos;
  online: boolean;
  slots: (Server | null)[];
}

export interface Cooler {
  id: number;
  pos: Pos;
  online: boolean;
}

export interface Pool {
  id: number;
  name: string;

  heat: number;

  mode: number;
}

export type JobKind = 'server' | 'rack' | 'cooler' | 'supply' | 'repair' | 'service' | 'remove' | 'remove-cooler' | 'remove-rack';

export interface Job {
  id: number;
  kind: JobKind;

  target: number;
  label: string;
  total: number;
  left: number;
  started: boolean;

  startedTick?: number;
}

export interface Infra {
  racks: Rack[];
  coolers: Cooler[];
  pools: Pool[];
  supply: number;
}

export const isLB = (s: Server | null) => !!s && SERVER_TYPES[s.type].isLB === true;

export function findServer(inf: Infra, id: number): { rack: Rack; slot: number; s: Server } | null {
  for (const rack of inf.racks) {
    const slot = rack.slots.findIndex((s) => s?.id === id);
    if (slot >= 0) return { rack, slot, s: rack.slots[slot]! };
  }
  return null;
}

function poolHeads(inf: Infra): { pool: Pool; rack: Rack }[] {
  const out: { pool: Pool; rack: Rack }[] = [];
  for (const pool of inf.pools) {
    const f = findServer(inf, pool.id);
    if (f) out.push({ pool, rack: f.rack });
  }
  return out;
}

const dist = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.y - b.y);

export function poolOfRack(inf: Infra, rack: Rack): Pool | null {
  const heads = poolHeads(inf);
  const own = heads.find((h) => h.rack.id === rack.id);
  if (own) return own.pool;
  let best: { pool: Pool; d: number } | null = null;
  for (const h of heads) {
    const d = dist(h.rack.pos, rack.pos);
    if (!best || d < best.d) best = { pool: h.pool, d };
  }
  return best?.pool ?? null;
}

export function poolOfCooler(inf: Infra, pos: Pos): Pool | null {
  let best: { rack: Rack; d: number } | null = null;
  for (const rack of inf.racks) {
    const d = dist(rack.pos, pos);
    if (!best || d < best.d) best = { rack, d };
  }
  return best ? poolOfRack(inf, best.rack) : null;
}

export interface PoolSpec {
  id: number;
  name: string;
  available: boolean;

  cpu: number;
  ram: number;
  net: number;
  throughput: number;
  basePower: number;
  serverPower: number;
  cooling: number;
  coolers: number;
  servers: number;
}

const STOPS_TARGET: JobKind[] = ['repair', 'service'];

export const busyTarget = (job: Job | undefined): number => (job?.started && STOPS_TARGET.includes(job.kind) ? job.target : -1);

export function poolSpec(inf: Infra, pool: Pick<Pool, 'id' | 'name'>, busy: number): PoolSpec {
  const spec: PoolSpec = {
    id: pool.id, name: pool.name, available: false, cpu: 0, ram: 0, net: 0, throughput: 0,
    basePower: 0, serverPower: 0, cooling: 0, coolers: 0, servers: 0,
  };
  const lb = findServer(inf, pool.id);
  if (!lb || !lb.s.online || busy === pool.id) return spec;
  for (const rack of inf.racks) {
    if (poolOfRack(inf, rack)?.id !== pool.id) continue;
    for (const s of rack.slots) {
      if (!s || isLB(s) || !s.online || s.broken || s.id === busy) continue;
      const t = SERVER_TYPES[s.type];
      spec.cpu += t.cpu;
      spec.ram += t.ram;
      spec.net += t.net;
      spec.serverPower += t.power;
      spec.servers++;
    }
  }
  spec.coolers = inf.coolers.filter((c) => c.online && c.id !== busy && poolOfCooler(inf, c.pos)?.id === pool.id).length;
  spec.basePower = SERVER_TYPES.lb.power + spec.coolers * BALANCE.coolerDraw;
  spec.throughput = BALANCE.lbThroughput;
  spec.available = spec.servers > 0;

  const byLoad = Math.floor((spec.coolers * BALANCE.coolerPower) / Math.max(1, spec.serverPower));
  spec.cooling = Math.min(spec.coolers, byLoad, BALANCE.maxCooling);
  return spec;
}

export function upkeepOf(inf: Infra): number {
  const servers = inf.racks.reduce((n, r) => n + r.slots.filter((s) => s?.online).length, 0);
  return (servers + inf.coolers.filter((c) => c.online).length) * BALANCE.upkeep;
}

export function finishJob(inf: Infra, job: Job): void {
  const f = findServer(inf, job.target);
  switch (job.kind) {
    case 'server':
      if (!f) return;
      f.s.online = true;
      if (isLB(f.s)) {
        const name = ['A', 'B', 'C', 'D'].find((n) => !inf.pools.some((p) => p.name === n)) ?? '?';
        inf.pools.push({ id: f.s.id, name, heat: 0, mode: 0 });
      }
      return;
    case 'rack': {
      const r = inf.racks.find((k) => k.id === job.target);
      if (r) r.online = true;
      return;
    }
    case 'cooler': {
      const c = inf.coolers.find((k) => k.id === job.target);
      if (c) c.online = true;
      return;
    }
    case 'supply':
      inf.supply += BALANCE.supplyStep;
      return;
    case 'repair':
    case 'service':
      if (!f) return;
      f.s.broken = false;
      f.s.wear = 0;
      return;
    case 'remove':
      if (!f) return;
      f.rack.slots[f.slot] = null;
      inf.pools = inf.pools.filter((p) => p.id !== job.target);
      return;
    case 'remove-cooler':
      inf.coolers = inf.coolers.filter((c) => c.id !== job.target);
      return;
    case 'remove-rack':
      inf.racks = inf.racks.filter((r) => r.id !== job.target);
  }
}

export function advanceJobs(inf: Infra, jobs: Job[]): Job | null {
  let done: Job | null = null;
  const j = jobs[0];
  if (j?.started && --j.left <= 0) {
    jobs.shift();
    finishJob(inf, j);
    done = j;
  }
  if (jobs[0]) jobs[0].started = true;
  return done;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const copyInfra = (w: Infra): Infra => clone({ racks: w.racks, coolers: w.coolers, pools: w.pools, supply: w.supply });

export function projectBoundary(inf: Infra, queue: Job[], startTick: number, boundaryTick: number): void {
  let at = startTick;
  while (queue[0]?.started) {
    const job = queue[0];
    const done = (job.startedTick ?? at) + Math.round(BALANCE.installSeconds / 0.1);
    if (done > boundaryTick) break;
    at = done;
    advanceJobs(inf, queue);
    const next = queue[0];
    if (next) next.startedTick = at;
    if (at === boundaryTick) break;
  }
  const next = queue[0];
  if (next?.started && next.startedTick === undefined) next.startedTick = boundaryTick;
}

export function projectInfra(inf: Infra, jobs: Job[], horizon: number, startTick = 0): { infra: Infra; busy: number }[] {
  const cur = copyInfra(inf);
  const queue = clone(jobs);
  const out: { infra: Infra; busy: number }[] = [];
  const ticksPerSlot = Math.round(SLOT_SEC / 0.1);
  for (let k = 0; k < horizon; k++) {
    if (k > 0) projectBoundary(cur, queue, startTick + (k - 1) * ticksPerSlot, startTick + k * ticksPerSlot);
    out.push({ infra: copyInfra(cur), busy: busyTarget(queue[0]) });
  }
  return out;
}
