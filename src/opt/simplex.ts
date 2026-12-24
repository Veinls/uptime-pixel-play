// Симплекс-метод (табличный, двухфазный). Не зависит ни от игры, ни от графики.
//
// Задача задаётся в общем виде: минимизировать c·x при линейных ограничениях (<=, >=, =) и x >= 0.
// Модуль приводит её к стандартной форме (добавочные, избыточные и искусственные переменные),
// строит начальное допустимое базисное решение первой фазой, а затем улучшает его второй фазой.
// Каждый шаг — честное симплексное преобразование таблицы (pivot).

export type Sense = '<=' | '>=' | '=';

export interface LinearConstraint {

  name: string;
  coef: Record<string, number>;
  sense: Sense;
  rhs: number;
}

export interface LinearProgram {

  variables: string[];

  objective: Record<string, number>;
  constraints: LinearConstraint[];
}

export type ColumnKind = 'decision' | 'slack' | 'surplus' | 'artificial';

export interface Column {
  name: string;
  kind: ColumnKind;
}

export type PivotRule = 'dantzig' | 'bland';

export interface SimplexStep {
  iteration: number;
  phase: 1 | 2;
  entering: string;
  leaving: string;

  theta: number;

  objective: number;

  values?: Record<string, number>;
}

export type SimplexStatus = 'optimal' | 'infeasible' | 'unbounded' | 'iteration-limit';

export interface SimplexResult {
  status: SimplexStatus;

  values: Record<string, number>;

  objective: number;
  iterations: number;
  /** Остаток первой фазы: сумма искусственных переменных. > 0 — задача недопустима */
  infeasibility: number;
  basis: string[];
  steps: SimplexStep[];
}

export const EPS = 1e-9;

export class Tableau {
  cols: Column[] = [];

  A: number[][] = [];

  b: number[] = [];

  basis: number[] = [];

  cost: number[] = [];

  rowNames: string[] = [];
  phase: 1 | 2 = 1;
  iterations = 0;
  steps: SimplexStep[] = [];

  trace = false;
  /** Строки, оказавшиеся линейно зависимыми: их искусственная переменная остаётся в базисе на нуле */
  redundantRows: number[] = [];
  private colIndex = new Map<string, number>();

  static fromProgram(lp: LinearProgram): Tableau {
    const T = new Tableau();
    const addCol = (name: string, kind: ColumnKind, cost = 0) => {
      if (T.colIndex.has(name)) throw new Error(`duplicate column ${name}`);
      T.colIndex.set(name, T.cols.length);
      T.cols.push({ name, kind });
      T.cost.push(cost);
      for (const row of T.A) row.push(0);
      return T.cols.length - 1;
    };
    for (const v of lp.variables) addCol(v, 'decision', lp.objective[v] ?? 0);

    for (const c of lp.constraints) {

      const flip = c.rhs < 0;
      const sense: Sense = flip ? (c.sense === '<=' ? '>=' : c.sense === '>=' ? '<=' : '=') : c.sense;
      const row = new Array(T.cols.length).fill(0);
      for (const [v, a] of Object.entries(c.coef)) {
        const j = T.colIndex.get(v);
        if (j === undefined) throw new Error(`unknown variable ${v} in ${c.name}`);
        row[j] = flip ? -a : a;
      }
      T.A.push(row);
      T.b.push(flip ? -c.rhs : c.rhs);
      T.rowNames.push(c.name);
      const r = T.A.length - 1;
      if (sense === '<=') {
        const j = addCol(`s:${c.name}`, 'slack');
        T.A[r][j] = 1;
        T.basis.push(j);
      } else if (sense === '>=') {
        const j = addCol(`e:${c.name}`, 'surplus');
        T.A[r][j] = -1;
        const a = addCol(`a:${c.name}`, 'artificial');
        T.A[r][a] = 1;
        T.basis.push(a);
      } else {
        const a = addCol(`a:${c.name}`, 'artificial');
        T.A[r][a] = 1;
        T.basis.push(a);
      }
    }
    // Без искусственных переменных начальный базис из добавочных уже допустим: первая фаза не нужна.
    if (!T.cols.some((c) => c.kind === 'artificial')) T.phase = 2;
    return T;
  }

  col(name: string): number {
    const j = this.colIndex.get(name);
    if (j === undefined) throw new Error(`unknown column ${name}`);
    return j;
  }

  /** Стоимость столбца в текущей фазе: в первой минимизируем сумму искусственных. */
  private phaseCost(j: number): number {
    if (this.phase === 1) return this.cols[j].kind === 'artificial' ? 1 : 0;
    return this.cost[j];
  }

  reducedCosts(): number[] {
    const d = this.cols.map((_, j) => this.phaseCost(j));
    for (let r = 0; r < this.A.length; r++) {
      const cb = this.phaseCost(this.basis[r]);
      if (cb === 0) continue;
      const row = this.A[r];
      for (let j = 0; j < d.length; j++) d[j] -= cb * row[j];
    }
    for (const j of this.basis) d[j] = 0;
    return d;
  }

  objective(): number {
    let z = 0;
    for (let r = 0; r < this.A.length; r++) z += this.phaseCost(this.basis[r]) * this.b[r];
    return z;
  }

  originalObjective(): number {
    let z = 0;
    for (let r = 0; r < this.A.length; r++) z += this.cost[this.basis[r]] * this.b[r];
    return z;
  }

  isBasic(j: number): boolean {
    return this.basis.includes(j);
  }

  /** Может ли столбец входить в базис: во второй фазе искусственные переменные запрещены. */
  canEnter(j: number): boolean {
    if (this.isBasic(j)) return false;
    return !(this.phase === 2 && this.cols[j].kind === 'artificial');
  }

  enteringCandidates(): { col: number; name: string; d: number }[] {
    const d = this.reducedCosts();
    const out: { col: number; name: string; d: number }[] = [];
    for (let j = 0; j < this.cols.length; j++) if (this.canEnter(j)) out.push({ col: j, name: this.cols[j].name, d: d[j] });
    return out;
  }

  ratioTest(j: number): { row: number; leaving: string; ratio: number }[] {
    const out: { row: number; leaving: string; ratio: number }[] = [];
    for (let r = 0; r < this.A.length; r++) {
      const a = this.A[r][j];
      if (a > EPS) out.push({ row: r, leaving: this.cols[this.basis[r]].name, ratio: Math.max(0, this.b[r]) / a });
    }
    return out;
  }

  isOptimal(): boolean {
    return this.enteringCandidates().every((c) => c.d >= -EPS);
  }

  isFeasible(): boolean {
    return this.b.every((v) => v >= -1e-7);
  }

  pivot(r: number, j: number): void {
    const p = this.A[r][j];
    if (Math.abs(p) < EPS) throw new Error('zero pivot');
    const rowR = this.A[r];
    for (let k = 0; k < rowR.length; k++) rowR[k] /= p;
    this.b[r] /= p;
    for (let i = 0; i < this.A.length; i++) {
      if (i === r) continue;
      const f = this.A[i][j];
      if (f === 0) continue;
      const row = this.A[i];
      for (let k = 0; k < row.length; k++) row[k] -= f * rowR[k];
      this.b[i] -= f * this.b[r];
      if (Math.abs(this.b[i]) < 1e-12) this.b[i] = 0;
    }
    this.basis[r] = j;
  }

  /** Выбор входящей переменной по правилу (Данциг — самая отрицательная оценка, Бленд — первая отрицательная). */
  chooseEntering(rule: PivotRule): number {
    const cands = this.enteringCandidates().filter((c) => c.d < -EPS);
    if (cands.length === 0) return -1;
    if (rule === 'bland') return cands[0].col;
    let best = cands[0];
    for (const c of cands) if (c.d < best.d - EPS) best = c;
    return best.col;
  }

  /** Выбор выходящей: минимальное отношение, при равенстве — меньший номер базисного столбца (Бленд). */
  chooseLeaving(j: number): number {
    let best = -1;
    let bestRatio = Infinity;
    for (const { row, ratio } of this.ratioTest(j)) {
      if (ratio < bestRatio - EPS || (Math.abs(ratio - bestRatio) <= EPS && this.basis[row] < this.basis[best])) {
        best = row;
        bestRatio = ratio;
      }
    }
    return best;
  }

  step(rule: PivotRule): 'optimal' | 'unbounded' | 'pivoted' {
    const j = this.chooseEntering(rule);
    if (j < 0) return 'optimal';
    const r = this.chooseLeaving(j);
    if (r < 0) return 'unbounded';
    this.applyPivot(r, j);
    return 'pivoted';
  }

  applyPivot(r: number, j: number): SimplexStep {
    const leaving = this.cols[this.basis[r]].name;
    const theta = Math.max(0, this.b[r]) / this.A[r][j];
    this.pivot(r, j);
    this.iterations++;
    const s: SimplexStep = {
      iteration: this.iterations,
      phase: this.phase,
      entering: this.cols[j].name,
      leaving,
      theta,
      objective: this.objective(),
    };
    if (this.trace) s.values = this.values();
    this.steps.push(s);
    return s;
  }

  /**
   * Прогнать текущую фазу до конца. Правило Данцига быстрее, но может зациклиться на вырожденных
   * вершинах; если цель долго не улучшается, переходим на правило Бленда — оно гарантирует конец.
   */
  run(rule: PivotRule, maxIter = 500): 'optimal' | 'unbounded' | 'iteration-limit' {
    let current = rule;
    let stall = 0;
    let last = this.objective();
    for (let i = 0; i < maxIter; i++) {
      const res = this.step(current);
      if (res !== 'pivoted') return res;
      const z = this.objective();
      if (z < last - EPS) {
        stall = 0;
        last = z;
      } else if (++stall > 2 * this.A.length + 2) {
        current = 'bland';
      }
    }
    return 'iteration-limit';
  }

  /**
   * Завершение первой фазы: если искусственные переменные не обнулились — задача недопустима.
   * Иначе выводим оставшиеся (нулевые) искусственные из базиса и переходим ко второй фазе.
   */
  finishPhase1(): boolean {
    if (this.phase === 2) return true;
    if (this.objective() > 1e-7) return false;
    for (let r = 0; r < this.A.length; r++) {
      if (this.cols[this.basis[r]].kind !== 'artificial') continue;
      let j = -1;
      for (let k = 0; k < this.cols.length; k++) {
        if (this.cols[k].kind !== 'artificial' && !this.isBasic(k) && Math.abs(this.A[r][k]) > 1e-7) {
          j = k;
          break;
        }
      }
      if (j >= 0) this.pivot(r, j);
      else this.redundantRows.push(r);
    }
    this.phase = 2;
    return true;
  }

  values(): Record<string, number> {
    const v: Record<string, number> = {};
    for (const c of this.cols) v[c.name] = 0;
    this.basis.forEach((j, r) => {
      v[this.cols[j].name] = Math.abs(this.b[r]) < 1e-10 ? 0 : this.b[r];
    });
    return v;
  }

  basisNames(): string[] {
    return this.basis.map((j) => this.cols[j].name);
  }

  /** Сумма искусственных переменных (остаток первой фазы). */
  artificialSum(): number {
    let s = 0;
    this.basis.forEach((j, r) => {
      if (this.cols[j].kind === 'artificial') s += Math.max(0, this.b[r]);
    });
    return s;
  }
}

export function solve(lp: LinearProgram, rule: PivotRule = 'dantzig', trace = false): SimplexResult {
  const T = Tableau.fromProgram(lp);
  T.trace = trace;
  const done = (status: SimplexStatus): SimplexResult => ({
    status,
    values: T.values(),
    objective: T.originalObjective(),
    iterations: T.iterations,
    infeasibility: T.artificialSum(),
    basis: T.basisNames(),
    steps: T.steps,
  });
  if (T.phase === 1) {
    const r1 = T.run(rule);
    if (r1 === 'iteration-limit') return done('iteration-limit');
    if (!T.finishPhase1()) return done('infeasible');
  }
  const r2 = T.run(rule);
  return done(r2 === 'optimal' ? 'optimal' : r2);
}

export function checkConstraints(lp: LinearProgram, values: Record<string, number>, tol = 1e-6): { name: string; ok: boolean; lhs: number; rhs: number }[] {
  return lp.constraints.map((c) => {
    let lhs = 0;
    for (const [v, a] of Object.entries(c.coef)) lhs += a * (values[v] ?? 0);
    const ok = c.sense === '<=' ? lhs <= c.rhs + tol : c.sense === '>=' ? lhs >= c.rhs - tol : Math.abs(lhs - c.rhs) <= tol;
    return { name: c.name, ok, lhs, rhs: c.rhs };
  });
}
