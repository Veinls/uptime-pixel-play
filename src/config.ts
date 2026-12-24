import type { PoolMode } from './opt/bellman';

export const PX = 3;
export const GAME_W = 960;
export const GAME_H = 540;

export const FONT = '"Press Start 2P", monospace';

export type ServerTypeId = 'basic' | 'pro' | 'lb';

export interface ServerType {
  id: ServerTypeId;
  name: string;

  cost: number;

  cpu: number;
  ram: number;
  net: number;

  power: number;

  isLB?: boolean;
}

export const SERVER_TYPES: Record<ServerTypeId, ServerType> = {
  basic: { id: 'basic', name: 'Basic', cost: 120, cpu: 12, ram: 16, net: 12, power: 1 },
  pro: { id: 'pro', name: 'Pro', cost: 400, cpu: 48, ram: 24, net: 24, power: 3 },
  lb: { id: 'lb', name: 'Балансир', cost: 350, cpu: 0, ram: 0, net: 0, power: 0.5, isLB: true },
};

export const MODES: PoolMode[] = [
  { name: 'ожидание', cpu: 0, power: 0.2, heat: -2 },
  { name: 'экономичный', cpu: 0.55, power: 0.5, heat: -1 },
  { name: 'обычный', cpu: 1, power: 1, heat: 1 },
  { name: 'турбо', cpu: 1.4, power: 1.8, heat: 2 },
];

export type ProfileId = 'web' | 'compute' | 'video';

export interface ClientProfile {
  id: ProfileId;
  name: string;
  cpu: number;
  ram: number;
  net: number;

  price: number;

  size: number;
}

export const PROFILES: Record<ProfileId, ClientProfile> = {
  web: { id: 'web', name: 'веб', cpu: 2, ram: 4, net: 1, price: 8, size: 3 },
  compute: { id: 'compute', name: 'вычисления', cpu: 8, ram: 2, net: 1, price: 17, size: 1.5 },
  video: { id: 'video', name: 'видео', cpu: 2, ram: 2, net: 6, price: 11, size: 2 },
};

export const BALANCE = {
  // --- Время ---

  runDays: 7,

  dayLengthSec: 90,

  slotsPerDay: 6,

  horizon: 3,

  dayCurve: [0.8, 1, 1.35, 1.5, 0.6, 0.4],

  // --- Старт ---
  startMoney: 600,

  // --- Инфраструктура ---
  maxRacks: 4,
  rackSlots: 6,
  rackCost: 200,

  maxPools: 2,

  lbPorts: 4,

  lbThroughput: 30,
  maxCoolers: 6,
  coolerCost: 300,

  coolerPower: 5,

  maxCooling: 2,

  coolerDraw: 0.5,

  startSupply: 8,
  supplyStep: 8,
  supplyStepCost: 350,
  maxSupply: 41,

  sellRefund: 0.5,

  // --- Работы, интервалов ---
  installSlots: 1,

  installSeconds: 3,
  supplySlots: 1,
  repairSlots: 1,
  removeSlots: 1,

  maxJobs: 6,

  linkSlots: 1,

  // --- Нагрев и износ ---

  maxHeat: 3,

  heatTemp: [24, 32, 40, 48],

  modeWear: [0, 1, 2, 4],

  heatWear: [0, 0, 2, 5],

  repairCostShare: 0.25,

  serviceCostShare: 0.1,

  // --- Расходы ---

  powerPrice: 1.8,

  upkeep: 0.5,

  rentBase: 40,
  rentPerRack: 25,

  // --- Контракты ---

  penaltyShare: 0.45,

  clientGrowth: 1.16,

  offerGrowth: 0.45,

  demandNoise: 0.06,

  // --- Финальный контракт ---

  finalOfferDay: 5,
  finalSize: 10,
  finalMinShare: 0.85,

  // --- Персонаж ---

  playerSpeed: 150,

  reach: 22,

  // --- Очки (итог для таблицы лидеров) ---
  scorePerRenewal: 100,
  bankruptScoreK: 0.5,
};

export const SLOT_SEC = BALANCE.dayLengthSec / BALANCE.slotsPerDay;
