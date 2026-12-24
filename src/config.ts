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

export const BALANCE = {
  dayLengthSec: 90,
  slotsPerDay: 6,
  coolerDraw: 0.5,
  coolerPower: 5,
  installSeconds: 3,
  lbThroughput: 30,
  maxCooling: 2,
  supplyStep: 8,
  upkeep: 0.5,
  playerSpeed: 150,
};

export const SLOT_SEC = BALANCE.dayLengthSec / BALANCE.slotsPerDay;
