import { BALANCE, MODES, PROFILES, SERVER_TYPES, SLOT_SEC, type ProfileId, type ServerTypeId } from '../config';
import type { Replay, ReplayAction, RunResult } from '../game/types';
import { FlowSolver, flowKey, type FlowClient } from '../opt/allocation';
import { heatAfter } from '../opt/bellman';
import {
  advanceJobs,
  busyTarget,
  copyInfra,
  findServer,
  isLB,
  poolOfCooler,
  poolOfRack,
  poolSpec,
  projectInfra,
  upkeepOf,
  type Cooler,
  type Infra,
  type Job,
  type JobKind,
  type Pool,
  type PoolSpec,
  type Pos,
  type Rack,
  type Server,
} from './infra';
import { bellmanLog, makePlan, simplexLog, type AlgoLogDraft, type AlgoLogEntry, type Plan, type StageData } from './planner';

export type { Cooler, Job, Pool, Pos, Rack, Server } from './infra';
export type { AlgoLogEntry } from './planner';

/**
 * Версия правил симуляции. Сервер переигрывает забеги той же версией,
 * поэтому при ЛЮБОМ изменении логики или баланса её надо поднять (и пересобрать server/vendor/sim.js).
 */
export const SIM_VERSION = '2026.12.24-8';

export const TICK = 0.1;
const SLOT_TICKS = Math.round(SLOT_SEC / TICK);
const STATE_VERSION = 4;

const RECORDED = [
  'orderServer',
  'orderRack',
  'orderCooler',
  'orderSupply',
  'orderRepair',
  'orderRemove',
  'orderRemoveCooler',
  'orderRemoveRack',
  'acceptOffer',
  'declineOffer',
  'connect',
  'disconnect',
  'surrender',
] as const;

// ---------- Типы ----------

export interface Offer {
  id: number;
  name: string;
  profile: ProfileId;

  size: number;
  price: number;
  penalty: number;

  minShare: number;

  startDay: number | null;

  expiresDay: number;
  final: boolean;
}

export interface Contract {
  id: number;
  name: string;
  profile: ProfileId;
  size: number;
  price: number;
  penalty: number;
  minShare: number;
  final: boolean;

  day: number;

  renewals: number;

  demandSum: number;
  servedSum: number;

  lastShare: number | null;
  earned: number;
  penalties: number;
}

export interface Link {
  contract: number;
  pool: number;

  readyAt: number;

  closeAt: number | null;
}

export interface NewsItem {
  day: number;
  kind: 'report' | 'forecast' | 'info';
  text: string;
}

export interface Advice {
  level: 'bad' | 'warn' | 'info';
  text: string;
}

export type SimEventKind = 'mail' | 'contract-ok' | 'contract-bad' | 'bankrupt' | 'info' | 'warning' | 'interval' | 'new-day' | 'finished';

export interface SimEvent {
  kind: SimEventKind;
  text: string;
}

export type OrderError = 'money' | 'power' | 'occupied' | 'limit' | 'pools' | 'queue' | 'busy' | 'healthy' | 'missing' | 'game-over' | 'rack-not-empty';

export const ORDER_ERROR_TEXT: Record<OrderError, string> = {
  money: 'Не хватает денег',
  power: 'Не хватает питания: расширь ввод',
  occupied: 'Место занято',
  'rack-not-empty': 'Сначала сними оборудование со стойки',
  limit: 'Больше нельзя',
  pools: `Пулов может быть не больше ${BALANCE.maxPools}`,
  queue: `Очередь работ заполнена (${BALANCE.maxJobs})`,
  busy: 'Работа уже запланирована',
  healthy: 'Сервер как новый',
  missing: 'Здесь это сделать нельзя',
  'game-over': 'Игра окончена',
};

export type LinkState = 'none' | 'pending' | 'active' | 'closing';

interface DayTotals {
  revenue: number;
  penalty: number;
  power: number;
  upkeep: number;
  demand: number;
  served: number;
}

type World = Infra & { jobs: Job[]; links: Link[]; contracts: Contract[] };

const emptyDay = (): DayTotals => ({ revenue: 0, penalty: 0, power: 0, upkeep: 0, demand: 0, served: 0 });

const CLIENT_NAMES: Record<ProfileId, string[]> = {
  web: ['ПиццаБот', 'ТапокМаркет', 'БлогоЛента', 'Книжкин', 'Фермер24', 'ЧайникОнлайн', 'СоседиЧат', 'ЛапшаЭкспресс'],
  compute: ['КодРевью', 'ПогодаТут', 'ШахматыПро', 'ГеоКвест', 'СловоДня', 'ДжунСтарт'],
  video: ['СтримКот', 'КиноКот', 'ТурникТВ', 'ГрибнойСезон', 'МемоХаб', 'ВелоКарта'],
};

const OFFER_PLAN: ProfileId[][] = [
  ['compute', 'web'],
  ['video', 'compute'],
  ['web', 'video'],
  ['compute', 'video'],
  ['web', 'compute'],
  ['video', 'web'],
];

const SHARE_TIERS = [
  { share: 0.7, priceK: 0.92 },
  { share: 0.8, priceK: 1 },
  { share: 0.9, priceK: 1.12 },
];

const FINAL_NAME = 'ГосОблако';
const r1 = (v: number) => Math.round(v * 10) / 10;
const validPos = (p: Pos) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const money = (v: number) => `${v < 0 ? '-' : '+'}$${Math.abs(Math.round(v))}`;

export function slotLabel(daySlot: number): string {
  const from = (8 + daySlot * 4) % 24;
  return `${String(from).padStart(2, '0')}-${String(from + 4).padStart(2, '0')}ч`;
}

export type SimState = Record<string, unknown> & { version: number };

// ---------- Симуляция ----------

export class Simulation implements Infra {
  money = BALANCE.startMoney;
  racks: Rack[] = [];
  coolers: Cooler[] = [];
  pools: Pool[] = [];

  supply = BALANCE.startSupply;

  jobs: Job[] = [];
  offers: Offer[] = [];
  contracts: Contract[] = [];
  links: Link[] = [];
  news: NewsItem[] = [];
  algoLog: AlgoLogEntry[] = [];

  slot = 0;

  ticks = 0;
  gameOver = false;

  finished = false;
  bankrupt = false;

  victory = false;

  plan!: Plan;

  private planned!: World;

  demandNow: Record<number, number> = {};

  today: DayTotals = emptyDay();
  renewed = 0;
  lost = 0;
  peakServed = 0;
  private totalDemand = 0;
  private totalServed = 0;

  private nextId = 1;
  private logId = 1;
  private rngState = 1;
  private out: SimEvent[] = [];
  private solver = new FlowSolver();

  seed = 1;

  start: { rack: Pos; cooler: Pos };
  actions: ReplayAction[] = [];

  private acc = 0;

  private replaying = false;

  constructor(start: { rack: Pos; cooler: Pos }, seed = Date.now()) {
    this.seed = seed >>> 0 || 1;
    this.rngState = this.seed;
    this.start = { rack: { ...start.rack }, cooler: { ...start.cooler } };
    this.wrapRecorded();

    const rack = this.addRack(start.rack, true);
    const lb = this.newServer('lb', true);
    rack.slots[0] = lb;
    rack.slots[1] = this.newServer('basic', true);
    this.pools.push({ id: lb.id, name: 'A', heat: 0, mode: 0 });
    this.coolers.push({ id: this.nextId++, pos: { ...start.cooler }, online: true });

    const first = this.sign(this.makeOffer('web', { name: 'КотоФото', size: PROFILES.web.size, tier: 0 }), 1);
    this.links.push({ contract: first.id, pool: lb.id, readyAt: 0, closeAt: null });
    this.addNews('info', `Клиент ${FINAL_NAME} ищет подрядчика: письмо придёт утром дня ${BALANCE.finalOfferDay}. Стартового пула ему не хватит.`);
    this.morningOffers();
    this.beginInterval();
  }

  // ---------- Журнал забега и переигровка ----------

  private wrapRecorded() {
    const self = this as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of RECORDED) {
      const orig = self[name].bind(this);
      self[name] = (...args: unknown[]) => {
        if (!this.replaying && !this.gameOver) this.actions.push([this.ticks, name, JSON.parse(JSON.stringify(args)) as unknown[]]);
        return orig(...args);
      };
    }
  }

  replayData(): Replay {
    return { version: SIM_VERSION, seed: this.seed, start: this.start, ticks: this.ticks, actions: this.actions };
  }

  static replay(r: Replay, maxTicks = Infinity): Simulation {
    if (r.version !== SIM_VERSION) throw new Error('version');
    if (!Number.isInteger(r.ticks) || r.ticks < 0 || r.ticks > maxTicks) throw new Error('ticks');
    const sim = new Simulation(r.start, r.seed);
    sim.replaying = true;
    const self = sim as unknown as Record<string, (...args: unknown[]) => unknown>;
    let i = 0;
    for (let t = 0; t <= r.ticks; t++) {
      while (i < r.actions.length && r.actions[i][0] === t) {
        const [, name, args] = r.actions[i++];
        if (!(RECORDED as readonly string[]).includes(name)) throw new Error('action');
        self[name](...(Array.isArray(args) ? args : []));
      }
      if (i < r.actions.length && r.actions[i][0] < t) throw new Error('order');
      if (t < r.ticks && !sim.gameOver) sim.tick();
    }
    if (i !== r.actions.length) throw new Error('order');
    sim.replaying = false;
    return sim;
  }

  // ---------- Сохранение ----------

  toState(): SimState {
    const skip = ['out', 'solver', 'plan'];
    const state = JSON.parse(JSON.stringify(this, (k, v: unknown) => (skip.includes(k) ? undefined : v))) as Record<string, unknown>;
    return { ...state, version: STATE_VERSION };
  }

  static fromState(state: SimState): Simulation | null {
    if (!state || state.version !== STATE_VERSION) return null;
    const sim = new Simulation({ rack: { x: 0, y: 0 }, cooler: { x: 0, y: 0 } });
    const rest: Record<string, unknown> = { ...state };
    delete rest.version;
    Object.assign(sim, rest);
    sim.replaying = false;
    sim.out = [];

    sim.plan = sim.computePlan().plan;
    return sim;
  }

  // ---------- Время ----------

  step(dt: number): void {
    if (this.gameOver || dt <= 0) return;

    this.acc += dt;
    while (this.acc >= TICK) {
      this.acc -= TICK;
      this.tick();
      if (this.gameOver) return;
    }
  }

  private tick(): void {
    this.ticks++;
    const job = this.jobs[0];
    if (job?.started && job.startedTick !== undefined && this.ticks - job.startedTick >= Math.round(BALANCE.installSeconds / TICK)) {
      this.finishWork();
      this.push('interval', '');
      this.startQuickWork();
    }
    if (this.ticks % SLOT_TICKS !== 0) return;
    this.endInterval(job?.id);
    if (!this.gameOver) this.beginInterval();
  }

  get time(): number {
    return this.ticks * TICK;
  }

  get day(): number {
    return Math.floor(this.slot / BALANCE.slotsPerDay) + 1;
  }

  get daySlot(): number {
    return this.slot % BALANCE.slotsPerDay;
  }

  get slotProgress(): number {
    return (this.ticks % SLOT_TICKS) / SLOT_TICKS;
  }

  get hour(): number {
    return ((this.time / BALANCE.dayLengthSec) * 24 + 8) % 24;
  }

  drainEvents(): SimEvent[] {
    const e = this.out;
    this.out = [];
    return e;
  }

  // ---------- Интервал ----------

  private beginInterval(): void {

    this.links = this.links.filter((l) => l.closeAt === null || l.closeAt > this.slot);
    if (this.jobs[0] && !this.jobs[0].started) {
      this.jobs[0].started = true;
      this.jobs[0].startedTick = this.ticks;
    }

    this.demandNow = {};
    for (const c of this.contracts) {
      if (c.day !== this.day) continue;
      const noise = 1 + (this.rand() * 2 - 1) * BALANCE.demandNoise;
      this.demandNow[c.id] = r1(this.forecast(c, this.daySlot) * noise);
    }

    this.planned = {
      ...copyInfra(this),
      jobs: this.jobs.map((j) => ({ ...j })),
      links: this.links.map((l) => ({ ...l })),
      contracts: this.contracts.map((c) => ({ ...c })),
    };
    const { plan, stages, heat } = this.computePlan();
    this.plan = plan;

    plan.flow.pools.forEach((p, i) => {
      const pool = this.pools.find((k) => k.id === p.id);
      if (pool) pool.mode = plan.bellman.path[0].action[i];
    });

    this.logAlgo(simplexLog(plan));
    this.logAlgo(bellmanLog(stages, heat, plan));
    this.push('interval', '');
  }

  private computePlan() {
    const stages = this.stages(this.planned);
    const heat = stages[0].pools.map((p) => this.planned.pools.find((k) => k.id === p.id)?.heat ?? 0);
    return { plan: makePlan(stages, heat, this.solver), stages, heat };
  }

  private stages(w: World): StageData[] {
    const horizon = projectInfra(w, w.jobs, BALANCE.horizon, this.slot * SLOT_TICKS);
    const pools = new Map<number, string>();
    for (const h of horizon) for (const p of h.infra.pools) pools.set(p.id, p.name);
    return horizon.map(({ infra, busy }, k) => {
      const slot = this.slot + k;
      const day = Math.floor(slot / BALANCE.slotsPerDay) + 1;
      const daySlot = slot % BALANCE.slotsPerDay;

      const active = w.contracts.filter((c) => c.day === day);
      const clients: FlowClient[] = active.map((c) => ({
        id: c.id,
        name: c.name,
        demand: k === 0 ? (this.demandNow[c.id] ?? 0) : r1(this.forecast(c, daySlot)),
        price: c.price,
        penalty: c.penalty,
        cpu: PROFILES[c.profile].cpu,
        ram: PROFILES[c.profile].ram,
        net: PROFILES[c.profile].net,
      }));
      const open = (l: Link) => l.readyAt <= slot && (l.closeAt === null || l.closeAt > slot);
      return {
        label: `день ${day} ${slotLabel(daySlot)}`,
        supply: infra.supply,
        upkeep: upkeepOf(infra),
        pools: [...pools].map(([id, name]) => poolSpec(infra, { id, name }, busy)),
        clients,
        links: w.links.filter((l) => open(l) && active.some((c) => c.id === l.contract)).map((l): [number, number] => [l.contract, l.pool]),
      };
    });
  }

  private endInterval(startingJobId?: number): void {
    const { plan } = this;
    const best = plan.bellman.path[0];

    let demand = 0;
    let served = 0;
    for (const c of this.contracts) {
      const d = this.demandNow[c.id];
      if (d === undefined) continue;
      const s = this.served(c.id);
      c.demandSum += d;
      c.servedSum += s;
      c.earned += c.price * s;
      c.penalties += c.penalty * (d - s);
      demand += d;
      served += s;
    }
    const powerCost = best.power * BALANCE.powerPrice;
    this.money += plan.result.total - best.cost;
    this.today.revenue += plan.result.revenue;
    this.today.penalty += plan.result.penalty;
    this.today.power += powerCost;
    this.today.upkeep += best.cost - powerCost;
    this.today.demand += demand;
    this.today.served += served;
    this.totalDemand += demand;
    this.totalServed += served;
    this.peakServed = Math.max(this.peakServed, served);

    const busy = busyTarget(this.planned.jobs[0]);
    plan.flow.pools.forEach((p, i) => {
      const pool = this.pools.find((k) => k.id === p.id);
      if (!pool) return;
      pool.heat = heatAfter(pool.heat, poolSpec(this.planned, p, busy), MODES[best.action[i]]);
      this.wearPool(pool, best.action[i], busy);
    });

    const share = (c: Contract) => `${c.name} ${Math.round(this.shareOf(c) * 100)}% (норма ${Math.round(c.minShare * 100)}%)`;
    const fact = [
      `обработано ${r1(served)} из ${r1(demand)}, потеряно ${r1(demand - served)}, итог ${money(plan.result.total - best.cost)}`,
      `нагрев: ${this.pools.map((p) => `${p.name}=${p.heat} (${BALANCE.heatTemp[p.heat]}°C)`).join(', ')}`,
      `контракты за день: ${this.contracts.filter((c) => c.demandSum > 0).map(share).join(', ') || 'нет'}`,
    ];
    for (const e of this.algoLog) if (e.day === this.day && e.slot === this.daySlot) e.fact = fact;

    const job = this.jobs[0];
    if (job?.started && job.id === startingJobId && job.startedTick === undefined) this.finishWork();
    this.startQuickWork();

    const dayDone = this.daySlot === BALANCE.slotsPerDay - 1;
    if (dayDone) this.endDay();
    if (this.gameOver) return;
    this.slot++;
    if (dayDone) {
      this.push('new-day', `День ${this.day} из ${BALANCE.runDays}`);
      this.morningOffers();
    }
  }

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
    this.links = this.links.filter((l) => this.pools.some((p) => p.id === l.pool));
    this.push('info', `Готово: ${done.label}${refund > 0 ? ` (+$${refund})` : ''}`);
  }

  // ---------- Конец дня: аренда, продление контрактов, итог ----------

  private endDay(): void {
    const { rent, today: t } = this;
    const net = t.revenue - t.penalty - t.power - t.upkeep - rent;
    this.addNews(
      'report',
      `Итог дня: оплата $${Math.round(t.revenue)}, потери по договорам $${Math.round(t.penalty)}, электричество $${Math.round(t.power)}, ` +
        `обслуживание $${Math.round(t.upkeep)}, аренда $${rent}. Всего ${money(net)}. Обработано ${Math.round(this.todayShare * 100)}%.`,
    );
    this.today = emptyDay();

    if (this.money < rent) {
      this.gameOver = true;
      this.bankrupt = true;
      this.push('bankrupt', `Банкротство: нечем заплатить аренду $${rent}`);
      return;
    }
    this.money -= rent;
    this.push('info', `Списана аренда: $${rent}`);

    const last = this.day >= BALANCE.runDays;
    this.contracts = this.contracts.filter((c) => c.day !== this.day || this.renew(c, last));

    const before = this.offers.length;
    this.offers = this.offers.filter((o) => o.expiresDay > this.day);
    if (this.offers.length < before) this.push('info', 'Письмо без ответа: клиент ушёл');

    if (last) {
      this.gameOver = true;
      this.finished = true;
      this.push('finished', this.victory ? `${FINAL_NAME} продлил контракт: победа!` : 'Последний день закончен');
    }
  }

  private renew(c: Contract, last: boolean): boolean {
    const share = this.shareOf(c);
    if (share + 1e-9 < c.minShare) {
      this.lost++;
      this.links = this.links.filter((l) => l.contract !== c.id);
      this.push('contract-bad', `${c.name} не продлил контракт`);
      this.addNews('info', `${c.name} ушёл: обработано ${Math.floor(share * 100)}% при норме ${Math.round(c.minShare * 100)}%.`);
      return false;
    }
    this.renewed++;
    this.push('contract-ok', `${c.name} продлил контракт`);
    if (c.final && last && this.money > 0) this.victory = true;
    c.renewals++;
    c.lastShare = share;
    c.day++;
    c.size *= BALANCE.clientGrowth;
    c.demandSum = c.servedSum = 0;
    return true;
  }

  get rent(): number {
    return BALANCE.rentBase + BALANCE.rentPerRack * this.racks.length;
  }

  shareOf(c: Contract): number {
    return c.demandSum > 0 ? c.servedSum / c.demandSum : 1;
  }

  forecast(c: { size: number }, daySlot: number): number {
    return c.size * BALANCE.dayCurve[daySlot];
  }

  // ---------- Почта и контракты ----------

  private morningOffers(): void {
    if (this.day === BALANCE.finalOfferDay) {
      const p = PROFILES.compute;
      this.offers.push({
        id: this.nextId++,
        name: FINAL_NAME,
        profile: 'compute',
        size: BALANCE.finalSize,
        price: p.price,
        penalty: r1(p.price * BALANCE.penaltyShare),
        minShare: BALANCE.finalMinShare,
        startDay: BALANCE.runDays,
        expiresDay: BALANCE.runDays - 1,
        final: true,
      });
      this.push('mail', `${FINAL_NAME}: финальный контракт`);
      const peak = r1(BALANCE.finalSize * Math.max(...BALANCE.dayCurve));
      this.addNews('forecast', `${FINAL_NAME} начнёт работу утром дня ${BALANCE.runDays}. Вечерний пик: ${peak} единиц вычислений за интервал.`);
    }
    for (const profile of OFFER_PLAN[this.day - 1] ?? []) {
      const o = this.makeOffer(profile);
      this.offers.push(o);
      this.push('mail', `Письмо от ${o.name}`);
    }
  }

  private makeOffer(profile: ProfileId, fixed?: { name: string; size: number; tier: number }): Offer {
    const p = PROFILES[profile];
    const used = new Set([...this.contracts, ...this.offers].map((c) => c.name));
    const names = CLIENT_NAMES[profile].filter((n) => !used.has(n));
    const pick = names[Math.floor(this.rand() * names.length)];
    const rolled = Math.floor(this.rand() * SHARE_TIERS.length);
    const tier = SHARE_TIERS[fixed?.tier ?? rolled];
    const size = p.size * (1 + BALANCE.offerGrowth * (this.day - 1)) * (0.85 + this.rand() * 0.3);
    const price = r1(p.price * tier.priceK * (0.92 + this.rand() * 0.16));
    return {
      id: this.nextId++,
      name: fixed?.name ?? pick ?? `Клиент ${this.nextId}`,
      profile,
      size: r1(fixed?.size ?? size),
      price,
      penalty: r1(price * BALANCE.penaltyShare),
      minShare: tier.share,
      startDay: null,

      expiresDay: Math.min(this.day + 1, BALANCE.runDays - 1),
      final: false,
    };
  }

  private sign(o: Offer, day: number): Contract {
    const { id, name, profile, size, price, penalty, minShare, final } = o;
    const c: Contract = {
      id, name, profile, size, price, penalty, minShare, final,
      day, renewals: 0, demandSum: 0, servedSum: 0, lastShare: null, earned: 0, penalties: 0,
    };
    this.contracts.push(c);
    return c;
  }

  acceptOffer(id: number): boolean {
    const o = this.offers.find((k) => k.id === id);
    if (!o || this.gameOver) return false;
    this.offers = this.offers.filter((k) => k !== o);
    const day = o.startDay ?? this.day + 1;
    this.sign(o, day);
    this.push('info', `${o.name}: контракт с дня ${day}`);
    return true;
  }

  declineOffer(id: number): void {
    this.offers = this.offers.filter((o) => o.id !== id);
  }

  // ---------- Подключения клиентов к балансировщикам ----------

  portsUsed(pool: number): number {
    return this.links.filter((l) => l.pool === pool).length;
  }

  linkState(contract: number, pool: number): LinkState {
    const l = this.links.find((k) => k.contract === contract && k.pool === pool);
    if (!l) return 'none';
    if (l.closeAt !== null) return 'closing';
    return l.readyAt > this.slot ? 'pending' : 'active';
  }

  connect(contract: number, pool: number): string | null {
    if (this.gameOver) return 'Игра окончена';
    if (!this.contracts.some((c) => c.id === contract)) return 'Клиент уже ушёл';
    if (!this.pools.some((p) => p.id === pool)) return 'Нет такого пула';
    if (this.linkState(contract, pool) !== 'none') return 'Порт ещё занят этим клиентом';
    if (this.portsUsed(pool) >= BALANCE.lbPorts) return 'Нет свободных портов';
    this.links.push({ contract, pool, readyAt: this.slot + 1 + BALANCE.linkSlots, closeAt: null });
    return null;
  }

  disconnect(contract: number, pool: number): string | null {
    if (this.gameOver) return 'Игра окончена';
    const l = this.links.find((k) => k.contract === contract && k.pool === pool);
    if (!l) return 'Нет такого подключения';
    if (l.readyAt > this.slot) this.links = this.links.filter((k) => k !== l);
    else l.closeAt = this.slot + 1;
    return null;
  }

  // ---------- Покупки и работы ----------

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

  surrender(): void {
    if (this.gameOver) return;
    this.gameOver = true;
    this.finished = true;
    this.push('finished', 'Игра закончена досрочно');
  }

  // ---------- Чтение состояния для интерфейса ----------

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

  poolLoad(pool: Pool): Record<'cpu' | 'ram' | 'net' | 'throughput', { used: number; limit: number }> {
    const get = (kind: string) => {
      const l = this.plan.limits.find((k) => k.kind === kind && k.id === pool.id);
      return { used: l?.used ?? 0, limit: l?.limit ?? 0 };
    };
    return { cpu: get('cpu'), ram: get('ram'), net: get('net'), throughput: get('throughput') };
  }

  poolUtil(pool: Pool): number {
    return Math.max(0, ...Object.values(this.poolLoad(pool)).map((l) => (l.limit > 0 ? l.used / l.limit : 0)));
  }

  flow(contract: number, pool: number): number {
    return this.plan.result.x[flowKey(contract, pool)] ?? 0;
  }

  served(contract: number): number {
    return this.plan.result.served[contract] ?? 0;
  }

  get demandTotal(): number {
    return Object.values(this.demandNow).reduce((a, b) => a + b, 0);
  }

  get servedTotal(): number {
    return Object.values(this.plan.result.served).reduce((a, b) => a + b, 0);
  }

  get powerNow(): number {
    return this.plan.bellman.path[0].power;
  }

  get netNow(): number {
    return this.plan.result.total - this.plan.bellman.path[0].cost;
  }

  get todayShare(): number {
    return this.today.demand > 0 ? this.today.served / this.today.demand : 1;
  }

  get totalShare(): number {
    return this.totalDemand > 0 ? this.totalServed / this.totalDemand : 1;
  }

  get equipmentValue(): number {
    let v = this.racks.length * BALANCE.rackCost + this.coolers.length * BALANCE.coolerCost;
    for (const r of this.racks) for (const s of r.slots) if (s) v += SERVER_TYPES[s.type].cost;
    return v;
  }

  get netWorth(): number {
    return Math.max(0, this.money + this.equipmentValue * 0.5);
  }

  result(): RunResult {
    let score = this.netWorth * this.totalShare + BALANCE.scorePerRenewal * this.renewed;
    if (this.bankrupt) score *= BALANCE.bankruptScoreK;
    return {
      score: Math.max(0, Math.round(score)),
      days: Math.min(BALANCE.runDays, this.day),
      uptime: this.totalShare,
      completedOk: this.renewed,
      completedBad: this.lost,
      peakRps: r1(this.peakServed),
      netWorth: Math.round(this.netWorth),
      goalsDone: this.victory ? 1 : 0,
      bankrupt: this.bankrupt,
      victory: this.victory,
    };
  }

  advice(): Advice | null {
    const rackWith = (f: (s: Server) => boolean) => this.racks.findIndex((r) => r.slots.some((s) => !!s && f(s) && !this.jobFor(s.id)));
    const broken = rackWith((s) => s.broken);
    if (broken >= 0) return { level: 'bad', text: `Сломан сервер в стойке ${broken + 1}: подойди и нажми E` };
    const unlinked = this.contracts.find((c) => !this.links.some((l) => l.contract === c.id && l.closeAt === null));
    if (unlinked) {
      return { level: unlinked.day <= this.day ? 'bad' : 'warn', text: `${unlinked.name} не подключён: кликни по балансировщику и займи порт` };
    }
    const lossy = this.contracts
      .map((c) => ({ c, miss: (this.demandNow[c.id] ?? 0) - this.served(c.id) }))
      .filter((k) => k.miss > 0.05)
      .sort((a, b) => b.miss - a.miss)[0];
    if (lossy) return { level: 'bad', text: `${lossy.c.name} теряет ${r1(lossy.miss)} запр.: ${this.lossReason(lossy.c)}` };
    const hot = this.pools.find((p) => p.heat >= BALANCE.maxHeat);
    if (hot) return { level: 'warn', text: `Пул ${hot.name} на пределе нагрева: мощные режимы закрыты, пока не остынет` };
    const worn = rackWith((s) => s.wear >= 75);
    if (worn >= 0) return { level: 'warn', text: `Сервер в стойке ${worn + 1} скоро сломается: клик по нему — обслужить` };
    if (this.offers.length > 0) return { level: 'info', text: `Писем: ${this.offers.length}. Подойди к столу и нажми E` };
    return null;
  }

  private lossReason(c: Contract): string {
    const mine = this.links.filter((l) => l.contract === c.id && l.readyAt <= this.slot);
    if (mine.length === 0) return 'канал ещё настраивается';
    const names = { cpu: 'CPU', ram: 'RAM', net: 'сеть', throughput: 'балансир' } as const;
    const full: string[] = [];
    for (const l of mine) {
      const pool = this.pools.find((p) => p.id === l.pool);
      if (!pool) continue;
      const load = this.poolLoad(pool);
      if (load.cpu.limit <= 0) full.push(`пул ${pool.name} не работает`);
      for (const k of Object.keys(names) as (keyof typeof names)[]) {
        if (load[k].limit > 0 && load[k].limit - load[k].used < 1e-6) full.push(`${names[k]} пула ${pool.name}`);
      }
    }
    return full.length ? `предел: ${full.join(', ')}` : 'ресурсы заняты';
  }

  // ---------- Мелочи ----------

  private logAlgo(e: AlgoLogDraft) {
    this.algoLog.unshift({ ...e, id: this.logId++, day: this.day, slot: this.daySlot, fact: [] });
    if (this.algoLog.length > 24) this.algoLog.length = 24;
  }

  private addNews(kind: NewsItem['kind'], text: string) {
    this.news.unshift({ day: this.day, kind, text });
    if (this.news.length > 40) this.news.length = 40;
  }

  private rand(): number {
    let t = (this.rngState = (this.rngState + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private newServer(type: ServerTypeId, online: boolean): Server {
    return { id: this.nextId++, type, online, broken: false, wear: 0, fragility: 0.75 + this.rand() * 0.5 };
  }

  private addRack(pos: Pos, online: boolean): Rack {
    const r: Rack = { id: this.nextId++, pos: { x: pos.x, y: pos.y }, online, slots: new Array<null>(BALANCE.rackSlots).fill(null) };
    this.racks.push(r);
    return r;
  }

  private push(kind: SimEventKind, text: string): void {
    this.out.push({ kind, text });
  }
}

function idleDraw(type: ServerTypeId): number {
  const t = SERVER_TYPES[type];
  return t.power * (t.isLB ? 1 : MODES[0].power);
}
