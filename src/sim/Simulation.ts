import { BALANCE, MODES, SERVER_TYPES, SLOT_SEC, type ServerTypeId } from '../config';
import { heatAfter, solveBellman } from '../opt/bellman';
import { advanceJobs, busyTarget, findServer, isLB, poolOfCooler, poolOfRack, poolSpec, projectInfra, type Cooler, type Infra, type Job, type JobKind, type Pool, type PoolSpec, type Pos, type Rack, type Server } from './infra';

export type OrderError = 'money' | 'power' | 'occupied' | 'limit' | 'pools' | 'queue' | 'busy' | 'healthy' | 'missing' | 'game-over' | 'rack-not-empty';
const validPos = (p: Pos) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const TICK = 0.1;
const SLOT_TICKS = Math.round(SLOT_SEC / TICK);

// Временная инфраструктурная версия: клиентская нагрузка подключается отдельно.
export class Simulation implements Infra {
  money = BALANCE.startMoney;
  racks: Rack[] = [];
  coolers: Cooler[] = [];
  pools: Pool[] = [];
  supply = BALANCE.startSupply;
  jobs: Job[] = [];
  ticks = 0;
  slot = 0;
  gameOver = false;
  private nextId = 1;
  private acc = 0;
  private out: { kind: string; text: string }[] = [];
  constructor(start: { rack: Pos; cooler: Pos }) {
    const rack = this.addRack(start.rack, true);
    const lb = this.newServer('lb', true);
    rack.slots[0] = lb;
    rack.slots[1] = this.newServer('basic', true);
    this.pools.push({ id: lb.id, name: 'A', heat: 0, mode: 0 });
    this.coolers.push({ id: this.nextId++, pos: { ...start.cooler }, online: true });
    this.beginInterval();
  }
  step(dt: number): void {
    if (this.gameOver || dt <= 0) return;
    this.acc += dt;
    while (this.acc >= TICK) { this.acc -= TICK; this.tick(); }
  }
  private tick(): void {
    this.ticks++;
    const job = this.jobs[0];
    if (job?.started && job.startedTick !== undefined && this.ticks - job.startedTick >= Math.round(BALANCE.installSeconds / TICK)) {
      this.finishWork(); this.startQuickWork();
    }
    if (this.ticks % SLOT_TICKS !== 0) return;
    for (const pool of this.pools) {
      const spec = this.spec(pool);
      pool.heat = heatAfter(pool.heat, spec, MODES[pool.mode]);
      this.wearPool(pool, pool.mode, busyTarget(this.jobs[0]));
    }
    this.slot++;
    this.beginInterval();
  }
  private beginInterval(): void {
    if (!this.pools.length) return;
    const horizon = projectInfra(this, this.jobs, BALANCE.horizon, this.ticks);
    const stages = horizon.map(({ infra, busy }) => ({
      pools: this.pools.map((p) => poolSpec(infra, p, busy)),
      supply: infra.supply, powerPrice: BALANCE.powerPrice, fixedCost: 0,
    }));
    const plan = solveBellman({ stages, heat: this.pools.map((p) => p.heat), maxHeat: BALANCE.maxHeat, modes: MODES,
      // Клиентский доход будет подключён при интеграции.
      income: () => 0,
    });
    this.pools.forEach((pool, i) => { pool.mode = plan.path[0].action[i]; });
  }
  drainEvents(): { kind: string; text: string }[] { const events = this.out; this.out = []; return events; }
  private wearPool(pool: Pool, mode: number, busy: number): void {
    if (mode === 0) return;
    const rate = BALANCE.modeWear[mode] + BALANCE.heatWear[pool.heat];
    for (const rack of this.racks) {
      if (poolOfRack(this, rack)?.id !== pool.id) continue;
      for (const s of rack.slots) {
        if (!s || isLB(s) || !s.online || s.broken || s.id === busy) continue;
        s.wear = Math.min(100, s.wear + rate * s.fragility);
        if (s.wear < 100) continue;
        s.broken = true;
        this.push('warning', `Сломался ${SERVER_TYPES[s.type].name} в пуле ${pool.name}`);
      }
    }
  }

  private finishWork(): void {
    const j = this.jobs[0];
    const refund = j?.started && j.left <= 1 ? this.refundOf(j) : 0;
    const done = advanceJobs(this, this.jobs);
    if (!done) return;
    this.money += refund;
    this.push('info', `Готово: ${done.label}${refund > 0 ? ` (+$${refund})` : ''}`);
  }

  get plannedSupply(): number {
    return this.supply + this.jobs.filter((j) => j.kind === 'supply').length * BALANCE.supplyStep;
  }

  private idlePower(): number {
    let p = this.coolers.length * BALANCE.coolerDraw;
    for (const r of this.racks) for (const s of r.slots) if (s) p += idleDraw(s.type);
    return p;
  }

  private canOrder(cost: number, extraIdle = 0): OrderError | null {
    if (this.gameOver) return 'game-over';
    if (this.jobs.length >= BALANCE.maxJobs) return 'queue';

    if (extraIdle > 0 && this.idlePower() + extraIdle > this.plannedSupply + 1e-9) return 'power';
    if (this.money < cost) return 'money';
    return null;
  }

  private addJob(kind: JobKind, target: number, label: string, total: number): void {
    this.jobs.push({ id: this.nextId++, kind, target, label, total, left: total, started: false });
    this.startQuickWork();
  }

  private startQuickWork(): void {
    const job = this.jobs[0];
    if (job && job.startedTick === undefined) {
      job.started = true;
      job.startedTick = this.ticks;
    }
  }

  jobFor(target: number): Job | undefined {
    return this.jobs.find((j) => j.target === target);
  }

  orderServer(type: ServerTypeId, rack: number, slot: number): OrderError | null {
    const r = this.racks[rack];
    if (!Object.hasOwn(SERVER_TYPES, type) || !r) return 'missing';
    if (this.jobFor(r.id)?.kind === 'remove-rack') return 'busy';
    if (r.slots[slot] !== null) return 'occupied';
    const t = SERVER_TYPES[type];
    if (t.isLB) {
      if (r.slots.some(isLB)) return 'occupied';
      if (this.racks.flatMap((k) => k.slots).filter(isLB).length >= BALANCE.maxPools) return 'pools';
    }
    const err = this.canOrder(t.cost, idleDraw(type));
    if (err) return err;
    this.money -= t.cost;
    const s = this.newServer(type, false);
    r.slots[slot] = s;
    this.addJob('server', s.id, `монтаж ${t.name}`, BALANCE.installSlots);
    return null;
  }

  orderRack(pos: Pos): OrderError | null {
    if (!validPos(pos)) return 'missing';
    if (this.racks.length >= BALANCE.maxRacks) return 'limit';
    const err = this.canOrder(BALANCE.rackCost);
    if (err) return err;
    this.money -= BALANCE.rackCost;
    this.addJob('rack', this.addRack(pos, false).id, 'сборка стойки', BALANCE.installSlots);
    return null;
  }

  orderCooler(pos: Pos): OrderError | null {
    if (!validPos(pos)) return 'missing';
    if (this.coolers.length >= BALANCE.maxCoolers) return 'limit';
    const err = this.canOrder(BALANCE.coolerCost, BALANCE.coolerDraw);
    if (err) return err;
    this.money -= BALANCE.coolerCost;
    const c: Cooler = { id: this.nextId++, pos: { x: pos.x, y: pos.y }, online: false };
    this.coolers.push(c);
    this.addJob('cooler', c.id, 'монтаж кондиционера', BALANCE.installSlots);
    return null;
  }

  orderSupply(): OrderError | null {
    if (this.plannedSupply >= BALANCE.maxSupply) return 'limit';
    const err = this.canOrder(BALANCE.supplyStepCost);
    if (err) return err;
    this.money -= BALANCE.supplyStepCost;
    this.addJob('supply', 0, `ввод +${BALANCE.supplyStep} кВт`, BALANCE.supplySlots);
    return null;
  }

  repairCost(s: Server): number {
    return Math.round(SERVER_TYPES[s.type].cost * (s.broken ? BALANCE.repairCostShare : BALANCE.serviceCostShare));
  }

  orderRepair(serverId: number): OrderError | null {
    const s = findServer(this, serverId)?.s;
    if (!s || !s.online || isLB(s)) return 'missing';
    if (this.jobFor(serverId)) return 'busy';
    if (!s.broken && s.wear < 1) return 'healthy';
    const cost = this.repairCost(s);
    const err = this.canOrder(cost);
    if (err) return err;
    this.money -= cost;
    const kind = s.broken ? 'repair' : 'service';
    this.addJob(kind, serverId, `${s.broken ? 'ремонт' : 'обслуживание'} ${SERVER_TYPES[s.type].name}`, BALANCE.repairSlots);
    return null;
  }

  sellPrice(s: Server): number {
    return Math.round(SERVER_TYPES[s.type].cost * BALANCE.sellRefund * (s.broken ? 0.5 : 1));
  }

  private refundOf(j: Job): number {
    if (j.kind === 'remove-cooler') return Math.round(BALANCE.coolerCost * BALANCE.sellRefund);
    if (j.kind === 'remove-rack') return Math.round(BALANCE.rackCost * BALANCE.sellRefund);
    const s = j.kind === 'remove' ? findServer(this, j.target)?.s : undefined;
    return s ? this.sellPrice(s) : 0;
  }

  orderRemove(serverId: number): OrderError | null {
    const s = findServer(this, serverId)?.s;
    if (!s || !s.online) return 'missing';
    if (this.jobFor(serverId)) return 'busy';
    const err = this.canOrder(0);
    if (err) return err;
    this.addJob('remove', serverId, `демонтаж ${SERVER_TYPES[s.type].name}`, BALANCE.removeSlots);
    return null;
  }

  orderRemoveCooler(coolerId: number): OrderError | null {
    const c = this.coolers.find((k) => k.id === coolerId);
    if (!c || !c.online) return 'missing';
    if (this.jobFor(coolerId)) return 'busy';
    const err = this.canOrder(0);
    if (err) return err;
    this.addJob('remove-cooler', coolerId, 'демонтаж кондиционера', BALANCE.removeSlots);
    return null;
  }

  orderRemoveRack(rackId: number): OrderError | null {
    const rack = this.racks.find((r) => r.id === rackId);
    if (!rack || !rack.online) return 'missing';
    if (this.jobFor(rackId)) return 'busy';
    if (rack.slots.some(Boolean)) return 'rack-not-empty';
    const err = this.canOrder(0);
    if (err) return err;
    this.addJob('remove-rack', rackId, 'демонтаж стойки', BALANCE.removeSlots);
    return null;
  }

  rackPool(rack: number): Pool | null {
    return poolOfRack(this, this.racks[rack]);
  }

  poolAt(pos: Pos): Pool | null {
    return poolOfCooler(this, pos);
  }

  spec(pool: Pool): PoolSpec {
    return poolSpec(this, pool, busyTarget(this.jobs[0]));
  }

  isBusy(id: number): boolean {
    return busyTarget(this.jobs[0]) === id;
  }

  isWorking(s: Server | null): boolean {
    return !!s && s.online && !s.broken && !this.isBusy(s.id);
  }

  private newServer(type: ServerTypeId, online: boolean): Server {
    return { id: this.nextId++, type, online, broken: false, wear: 0, fragility: 1 };
  }
  private addRack(pos: Pos, online: boolean): Rack {
    const r: Rack = { id: this.nextId++, pos: { ...pos }, online, slots: new Array<null>(BALANCE.rackSlots).fill(null) };
    this.racks.push(r); return r;
  }
  private push(kind: string, text: string): void { this.out.push({ kind, text }); }
}
function idleDraw(type: ServerTypeId): number {
  const t = SERVER_TYPES[type]; return t.power * (t.isLB ? 1 : MODES[0].power);
}
