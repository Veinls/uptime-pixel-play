export interface RunResult {

  score: number;

  days: number;

  uptime: number;

  completedOk: number;
  completedBad: number;

  peakRps: number;

  netWorth: number;

  goalsDone: number;

  bankrupt: boolean;

  victory?: boolean;
}

export type ReplayAction = [number, string, unknown[]];

export interface Replay {

  version: string;
  seed: number;
  start: { rack: { x: number; y: number }; cooler: { x: number; y: number } };

  ticks: number;
  actions: ReplayAction[];
}

export interface RunSubmission extends RunResult {
  replay?: Replay;
}

export interface GameStartData {
  mode: 'new' | 'continue';
}
