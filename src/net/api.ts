import type { RunResult, RunSubmission } from '../game/types';

const BASE: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
const TOKEN_KEY = 'uptime-pixel-play:token';
const TIMEOUT_MS = 6000;

export interface User {
  id: number | string;
  username: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface BestRun {
  score: number;
  days: number;
  uptime: number;
  completedOk: number;
  completedBad: number;
  peakRps: number;
  netWorth: number;
  goalsDone: number;
  bankrupt: boolean;
  createdAt: string;
}

export interface SubmitResponse {
  id: number | string;
  rank: number | null;
  best: BestRun | null;
  isPersonalBest: boolean;

  result?: RunResult;
  verified?: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  username: string;
  score: number;
  days: number;
  uptime: number;
  completedOk: number;
  bankrupt: boolean;
  createdAt: string;
}

export interface MyRank {
  rank: number | null;
  best: BestRun | null;
  runs: number;
}

export type ApiErrorKind = 'offline' | 'unauthorized' | 'server';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get offline() {
    return this.kind === 'offline';
  }
}

export const OFFLINE_TEXT = 'Сервер рекордов недоступен';

// ---------- Состояние сессии ----------

let token: string | null = readToken();
let user: User | null = null;

let online: boolean | null = null;

function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(t: string | null) {
  token = t;
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Хранилище недоступно — токен живёт только до перезагрузки.
  }
}

export function currentUser(): User | null {
  return user;
}

export function hasToken(): boolean {
  return token !== null;
}

export function isOnline(): boolean | null {
  return online;
}

// ---------- Низкоуровневый запрос ----------

function humanize(status: number, raw: string | undefined, path: string): string {
  const msg = (raw ?? '').toLowerCase();
  if (status === 401 && path.startsWith('/auth/login')) return 'Неверное имя или пароль';
  if (status === 401) return 'Нужно войти заново';
  if (status === 409) return 'Это имя уже занято';
  if (status === 429) return 'Слишком много попыток, подожди немного';
  if (status === 400) {
    if (msg.includes('username')) return 'Имя: 3–20 символов, буквы, цифры, _ и -';
    if (msg.includes('password')) return 'Пароль: от 6 до 100 символов';

    if (raw && /[а-яё]/i.test(raw)) return raw;
    return 'Сервер не принял данные';
  }
  if (status === 413) return 'Слишком большой запрос';
  if (status >= 500) return 'Ошибка сервера рекордов, попробуй позже';
  if (raw && /[а-яё]/i.test(raw)) return raw;

  return `Сервер рекордов ответил ошибкой (${status})`;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch {

    online = false;
    throw new ApiError(OFFLINE_TEXT, 'offline');
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    online = false;
    throw new ApiError(OFFLINE_TEXT, 'offline', res.status);
  }
  online = true;

  if (res.status === 204) return undefined as T;

  let data: unknown = undefined;
  const text = await res.text().catch(() => '');
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {

      online = false;
      throw new ApiError(OFFLINE_TEXT, 'offline', res.status);
    }
  }

  if (!res.ok) {
    const raw = (data as { error?: string } | undefined)?.error;
    if (res.status === 401 && !path.startsWith('/auth/login')) {

      writeToken(null);
      user = null;
      throw new ApiError(humanize(401, raw, path), 'unauthorized', 401);
    }
    throw new ApiError(humanize(res.status, raw, path), 'server', res.status);
  }
  return data as T;
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  return new ApiError(OFFLINE_TEXT, 'offline');
}

// ---------- Публичные функции ----------

export async function register(username: string, password: string): Promise<User> {
  const r = await request<AuthResponse>('POST', '/auth/register', { username, password });
  writeToken(r.token);
  user = r.user;
  return r.user;
}

export async function login(username: string, password: string): Promise<User> {
  const r = await request<AuthResponse>('POST', '/auth/login', { username, password });
  writeToken(r.token);
  user = r.user;
  return r.user;
}

export async function logout(): Promise<void> {
  const had = token;
  if (had) {
    try {
      await request<void>('POST', '/auth/logout');
    } catch {
      // Неважно: локально всё равно выходим.
    }
  }
  writeToken(null);
  user = null;
}

export async function me(): Promise<User | null> {
  if (!token) {
    user = null;
    return null;
  }
  try {
    const r = await request<{ user: User }>('GET', '/auth/me');
    user = r.user;
    return user;
  } catch (e) {
    const err = toApiError(e);
    if (err.kind === 'unauthorized') return null;
    throw err;
  }
}

export async function health(): Promise<boolean> {
  try {
    await request<{ ok: boolean }>('GET', '/health');
    return true;
  } catch {
    return false;
  }
}

const int = (v: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  Math.min(max, Math.max(min, Math.round(Number.isFinite(v) ? v : 0)));

function sanitize(r: RunResult): RunResult {
  return {
    score: int(r.score, 0, 10_000_000),
    days: int(r.days, 1, 60),
    uptime: Math.min(1, Math.max(0, Number.isFinite(r.uptime) ? r.uptime : 0)),
    completedOk: int(r.completedOk),
    completedBad: int(r.completedBad),
    peakRps: int(r.peakRps),
    netWorth: int(r.netWorth, -1_000_000_000, 1_000_000_000),
    goalsDone: int(r.goalsDone),
    bankrupt: !!r.bankrupt,
  };
}

export function submitScore(result: RunSubmission): Promise<SubmitResponse> {
  if (!token) return Promise.reject(new ApiError('Нужно войти', 'unauthorized', 401));
  return request<SubmitResponse>('POST', '/scores', { ...sanitize(result), replay: result.replay });
}

export async function leaderboard(limit = 20): Promise<LeaderboardEntry[]> {
  const r = await request<{ entries: LeaderboardEntry[] }>('GET', `/leaderboard?limit=${limit}`);
  return r.entries ?? [];
}

export function myRank(): Promise<MyRank> {
  if (!token) return Promise.reject(new ApiError('Нужно войти', 'unauthorized', 401));
  return request<MyRank>('GET', '/leaderboard/me');
}

// ---------- Проверка сессии при запуске ----------

let sessionPromise: Promise<User | null> | null = null;

export function checkSession(): Promise<User | null> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      try {
        if (token) return await me();
        await health();
        return null;
      } catch {
        return null;
      }
    })();
  }
  return sessionPromise;
}
