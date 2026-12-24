// src/config.ts
var SERVER_TYPES = {
	basic: {
		id: "basic",
		name: "Basic",
		cost: 120,
		cpu: 12,
		ram: 16,
		net: 12,
		power: 1
	},
	pro: {
		id: "pro",
		name: "Pro",
		cost: 400,
		cpu: 48,
		ram: 24,
		net: 24,
		power: 3
	},
	lb: {
		id: "lb",
		name: "Балансир",
		cost: 350,
		cpu: 0,
		ram: 0,
		net: 0,
		power: .5,
		isLB: true
	}
};
var MODES = [
	{
		name: "ожидание",
		cpu: 0,
		power: .2,
		heat: -2
	},
	{
		name: "экономичный",
		cpu: .55,
		power: .5,
		heat: -1
	},
	{
		name: "обычный",
		cpu: 1,
		power: 1,
		heat: 1
	},
	{
		name: "турбо",
		cpu: 1.4,
		power: 1.8,
		heat: 2
	}
];
var PROFILES = {
	web: {
		id: "web",
		name: "веб",
		cpu: 2,
		ram: 4,
		net: 1,
		price: 8,
		size: 3
	},
	compute: {
		id: "compute",
		name: "вычисления",
		cpu: 8,
		ram: 2,
		net: 1,
		price: 17,
		size: 1.5
	},
	video: {
		id: "video",
		name: "видео",
		cpu: 2,
		ram: 2,
		net: 6,
		price: 11,
		size: 2
	}
};
var BALANCE = {
	runDays: 7,
	dayLengthSec: 90,
	slotsPerDay: 6,
	horizon: 3,
	dayCurve: [
		.8,
		1,
		1.35,
		1.5,
		.6,
		.4
	],
	startMoney: 600,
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
	coolerDraw: .5,
	startSupply: 8,
	supplyStep: 8,
	supplyStepCost: 350,
	maxSupply: 41,
	sellRefund: .5,
	installSlots: 1,
	installSeconds: 3,
	supplySlots: 1,
	repairSlots: 1,
	removeSlots: 1,
	maxJobs: 6,
	linkSlots: 1,
	maxHeat: 3,
	heatTemp: [
		24,
		32,
		40,
		48
	],
	modeWear: [
		0,
		1,
		2,
		4
	],
	heatWear: [
		0,
		0,
		2,
		5
	],
	repairCostShare: .25,
	serviceCostShare: .1,
	powerPrice: 1.8,
	upkeep: .5,
	rentBase: 40,
	rentPerRack: 25,
	penaltyShare: .45,
	clientGrowth: 1.16,
	offerGrowth: .45,
	demandNoise: .06,
	finalOfferDay: 5,
	finalSize: 10,
	finalMinShare: .85,
	playerSpeed: 150,
	reach: 22,
	scorePerRenewal: 100,
	bankruptScoreK: .5
};
var SLOT_SEC = BALANCE.dayLengthSec / BALANCE.slotsPerDay;
var Tableau = class Tableau {
	cols = [];
	A = [];
	b = [];
	basis = [];
	cost = [];
	rowNames = [];
	phase = 1;
	iterations = 0;
	steps = [];
	trace = false;
	/** Строки, оказавшиеся линейно зависимыми: их искусственная переменная остаётся в базисе на нуле */
	redundantRows = [];
	colIndex = /* @__PURE__ */ new Map();
	static fromProgram(lp) {
		const T = new Tableau();
		const addCol = (name, kind, cost = 0) => {
			if (T.colIndex.has(name)) throw new Error(`duplicate column ${name}`);
			T.colIndex.set(name, T.cols.length);
			T.cols.push({
				name,
				kind
			});
			T.cost.push(cost);
			for (const row of T.A) row.push(0);
			return T.cols.length - 1;
		};
		for (const v of lp.variables) addCol(v, "decision", lp.objective[v] ?? 0);
		for (const c of lp.constraints) {
			const flip = c.rhs < 0;
			const sense = flip ? c.sense === "<=" ? ">=" : c.sense === ">=" ? "<=" : "=" : c.sense;
			const row = new Array(T.cols.length).fill(0);
			for (const [v, a] of Object.entries(c.coef)) {
				const j = T.colIndex.get(v);
				if (j === void 0) throw new Error(`unknown variable ${v} in ${c.name}`);
				row[j] = flip ? -a : a;
			}
			T.A.push(row);
			T.b.push(flip ? -c.rhs : c.rhs);
			T.rowNames.push(c.name);
			const r = T.A.length - 1;
			if (sense === "<=") {
				const j = addCol(`s:${c.name}`, "slack");
				T.A[r][j] = 1;
				T.basis.push(j);
			} else if (sense === ">=") {
				const j = addCol(`e:${c.name}`, "surplus");
				T.A[r][j] = -1;
				const a = addCol(`a:${c.name}`, "artificial");
				T.A[r][a] = 1;
				T.basis.push(a);
			} else {
				const a = addCol(`a:${c.name}`, "artificial");
				T.A[r][a] = 1;
				T.basis.push(a);
			}
		}
		if (!T.cols.some((c) => c.kind === "artificial")) T.phase = 2;
		return T;
	}
	col(name) {
		const j = this.colIndex.get(name);
		if (j === void 0) throw new Error(`unknown column ${name}`);
		return j;
	}
	/** Стоимость столбца в текущей фазе: в первой минимизируем сумму искусственных. */
	phaseCost(j) {
		if (this.phase === 1) return this.cols[j].kind === "artificial" ? 1 : 0;
		return this.cost[j];
	}
	reducedCosts() {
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
	objective() {
		let z = 0;
		for (let r = 0; r < this.A.length; r++) z += this.phaseCost(this.basis[r]) * this.b[r];
		return z;
	}
	originalObjective() {
		let z = 0;
		for (let r = 0; r < this.A.length; r++) z += this.cost[this.basis[r]] * this.b[r];
		return z;
	}
	isBasic(j) {
		return this.basis.includes(j);
	}
	/** Может ли столбец входить в базис: во второй фазе искусственные переменные запрещены. */
	canEnter(j) {
		if (this.isBasic(j)) return false;
		return !(this.phase === 2 && this.cols[j].kind === "artificial");
	}
	enteringCandidates() {
		const d = this.reducedCosts();
		const out = [];
		for (let j = 0; j < this.cols.length; j++) if (this.canEnter(j)) out.push({
			col: j,
			name: this.cols[j].name,
			d: d[j]
		});
		return out;
	}
	ratioTest(j) {
		const out = [];
		for (let r = 0; r < this.A.length; r++) {
			const a = this.A[r][j];
			if (a > 1e-9) out.push({
				row: r,
				leaving: this.cols[this.basis[r]].name,
				ratio: Math.max(0, this.b[r]) / a
			});
		}
		return out;
	}
	isOptimal() {
		return this.enteringCandidates().every((c) => c.d >= -1e-9);
	}
	isFeasible() {
		return this.b.every((v) => v >= -1e-7);
	}
	pivot(r, j) {
		const p = this.A[r][j];
		if (Math.abs(p) < 1e-9) throw new Error("zero pivot");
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
	chooseEntering(rule) {
		const cands = this.enteringCandidates().filter((c) => c.d < -1e-9);
		if (cands.length === 0) return -1;
		if (rule === "bland") return cands[0].col;
		let best = cands[0];
		for (const c of cands) if (c.d < best.d - 1e-9) best = c;
		return best.col;
	}
	/** Выбор выходящей: минимальное отношение, при равенстве — меньший номер базисного столбца (Бленд). */
	chooseLeaving(j) {
		let best = -1;
		let bestRatio = 1e400;
		for (const { row, ratio } of this.ratioTest(j)) if (ratio < bestRatio - 1e-9 || Math.abs(ratio - bestRatio) <= 1e-9 && this.basis[row] < this.basis[best]) {
			best = row;
			bestRatio = ratio;
		}
		return best;
	}
	step(rule) {
		const j = this.chooseEntering(rule);
		if (j < 0) return "optimal";
		const r = this.chooseLeaving(j);
		if (r < 0) return "unbounded";
		this.applyPivot(r, j);
		return "pivoted";
	}
	applyPivot(r, j) {
		const leaving = this.cols[this.basis[r]].name;
		const theta = Math.max(0, this.b[r]) / this.A[r][j];
		this.pivot(r, j);
		this.iterations++;
		const s = {
			iteration: this.iterations,
			phase: this.phase,
			entering: this.cols[j].name,
			leaving,
			theta,
			objective: this.objective()
		};
		if (this.trace) s.values = this.values();
		this.steps.push(s);
		return s;
	}
	/**
	* Прогнать текущую фазу до конца. Правило Данцига быстрее, но может зациклиться на вырожденных
	* вершинах; если цель долго не улучшается, переходим на правило Бленда — оно гарантирует конец.
	*/
	run(rule, maxIter = 500) {
		let current = rule;
		let stall = 0;
		let last = this.objective();
		for (let i = 0; i < maxIter; i++) {
			const res = this.step(current);
			if (res !== "pivoted") return res;
			const z = this.objective();
			if (z < last - 1e-9) {
				stall = 0;
				last = z;
			} else if (++stall > 2 * this.A.length + 2) current = "bland";
		}
		return "iteration-limit";
	}
	/**
	* Завершение первой фазы: если искусственные переменные не обнулились — задача недопустима.
	* Иначе выводим оставшиеся (нулевые) искусственные из базиса и переходим ко второй фазе.
	*/
	finishPhase1() {
		if (this.phase === 2) return true;
		if (this.objective() > 1e-7) return false;
		for (let r = 0; r < this.A.length; r++) {
			if (this.cols[this.basis[r]].kind !== "artificial") continue;
			let j = -1;
			for (let k = 0; k < this.cols.length; k++) if (this.cols[k].kind !== "artificial" && !this.isBasic(k) && Math.abs(this.A[r][k]) > 1e-7) {
				j = k;
				break;
			}
			if (j >= 0) this.pivot(r, j);
			else this.redundantRows.push(r);
		}
		this.phase = 2;
		return true;
	}
	values() {
		const v = {};
		for (const c of this.cols) v[c.name] = 0;
		this.basis.forEach((j, r) => {
			v[this.cols[j].name] = Math.abs(this.b[r]) < 1e-10 ? 0 : this.b[r];
		});
		return v;
	}
	basisNames() {
		return this.basis.map((j) => this.cols[j].name);
	}
	/** Сумма искусственных переменных (остаток первой фазы). */
	artificialSum() {
		let s = 0;
		this.basis.forEach((j, r) => {
			if (this.cols[j].kind === "artificial") s += Math.max(0, this.b[r]);
		});
		return s;
	}
};
function solve(lp, rule = "dantzig", trace = false) {
	const T = Tableau.fromProgram(lp);
	T.trace = trace;
	const done = (status) => ({
		status,
		values: T.values(),
		objective: T.originalObjective(),
		iterations: T.iterations,
		infeasibility: T.artificialSum(),
		basis: T.basisNames(),
		steps: T.steps
	});
	if (T.phase === 1) {
		if (T.run(rule) === "iteration-limit") return done("iteration-limit");
		if (!T.finishPhase1()) return done("infeasible");
	}
	const r2 = T.run(rule);
	return done(r2 === "optimal" ? "optimal" : r2);
}
// src/opt/allocation.ts
var flowKey = (client, pool) => `x:${client}:${pool}`;
var poolOn = (p) => p.cpu > 0 && p.ram > 0 && p.net > 0 && p.throughput > 0;
function openPairs(inp) {
	const has = new Set(inp.links.map(([c, p]) => flowKey(c, p)));
	const out = [];
	for (const c of inp.clients) {
		if (c.demand <= 0) continue;
		for (const p of inp.pools) {
			const key = flowKey(c.id, p.id);
			if (poolOn(p) && has.has(key)) out.push({
				c,
				p,
				key
			});
		}
	}
	return out;
}
function buildFlowLP(inp) {
	const pairs = openPairs(inp);
	const constraints = [];
	for (const c of inp.clients) {
		const mine = pairs.filter((v) => v.c === c);
		if (mine.length > 0) constraints.push({
			name: `D:${c.id}`,
			coef: Object.fromEntries(mine.map((v) => [v.key, 1])),
			sense: "<=",
			rhs: c.demand
		});
	}
	for (const p of inp.pools) {
		const mine = pairs.filter((v) => v.p === p);
		if (mine.length === 0) continue;
		const row = (name, a, rhs) => constraints.push({
			name: `${name}:${p.id}`,
			coef: Object.fromEntries(mine.map((v) => [v.key, a(v.c)])),
			sense: "<=",
			rhs
		});
		row("C", (c) => c.cpu, p.cpu);
		row("M", (c) => c.ram, p.ram);
		row("B", (c) => c.net, p.net);
		row("L", () => 1, p.throughput);
	}
	return {
		variables: pairs.map((v) => v.key),
		objective: Object.fromEntries(pairs.map((v) => [v.key, -(v.c.price + v.c.penalty)])),
		constraints
	};
}
var idlePenalty = (inp) => inp.clients.reduce((s, c) => s + c.penalty * c.demand, 0);
function toResult(inp, r) {
	if (r.status !== "optimal") throw new Error(`симплекс-метод: ${r.status}`);
	const x = {};
	const served = {};
	let revenue = 0;
	let penalty = 0;
	for (const c of inp.clients) {
		let sum = 0;
		for (const p of inp.pools) {
			const v = Math.max(0, r.values[flowKey(c.id, p.id)] ?? 0);
			if (v > 0) x[flowKey(c.id, p.id)] = v;
			sum += v;
		}
		served[c.id] = Math.min(c.demand, sum);
		revenue += c.price * served[c.id];
		penalty += c.penalty * (c.demand - served[c.id]);
	}
	return {
		x,
		served,
		revenue,
		penalty,
		total: revenue - penalty,
		iterations: r.iterations
	};
}
function solveFlow(inp) {
	return toResult(inp, solve(buildFlowLP(inp)));
}
function traceFlow(inp) {
	const r = solve(buildFlowLP(inp), "dantzig", true);
	return {
		result: toResult(inp, r),
		steps: r.steps
	};
}
function flowLimits(inp, res) {
	const out = [];
	const add = (kind, id, label, used, limit) => out.push({
		kind,
		id,
		label,
		used,
		limit,
		active: limit - used <= 1e-6
	});
	for (const c of inp.clients) add("demand", c.id, `спрос ${c.name}`, res.served[c.id] ?? 0, c.demand);
	for (const p of inp.pools) {
		const sum = (a) => inp.clients.reduce((s, c) => s + a(c) * (res.x[flowKey(c.id, p.id)] ?? 0), 0);
		add("cpu", p.id, `CPU ${p.name}`, sum((c) => c.cpu), p.cpu);
		add("ram", p.id, `RAM ${p.name}`, sum((c) => c.ram), p.ram);
		add("net", p.id, `сеть ${p.name}`, sum((c) => c.net), p.net);
		add("throughput", p.id, `балансир ${p.name}`, sum(() => 1), p.throughput);
	}
	return out;
}
var FlowSolver = class {
	limit;
	cache = /* @__PURE__ */ new Map();
	solved = 0;
	reused = 0;
	constructor(limit = 4e3) {
		this.limit = limit;
	}
	solve(inp) {
		const key = JSON.stringify([
			inp.clients.map((c) => [
				c.id,
				c.demand,
				c.price,
				c.penalty,
				c.cpu,
				c.ram,
				c.net
			]),
			inp.pools.map((p) => [
				p.id,
				p.cpu,
				p.ram,
				p.net,
				p.throughput
			]),
			inp.links
		]);
		const hit = this.cache.get(key);
		if (hit) {
			this.reused++;
			return hit;
		}
		const res = solveFlow(inp);
		this.solved++;
		if (this.cache.size >= this.limit) this.cache.clear();
		this.cache.set(key, res);
		return res;
	}
};
// src/opt/bellman.ts
function actionsOf(stage, modeCount) {
	let out = [[]];
	for (const p of stage.pools) {
		const ms = p.available ? Array.from({ length: modeCount }, (_, i) => i) : [0];
		out = out.flatMap((a) => ms.map((m) => [...a, m]));
	}
	return out;
}
function stagePower(stage, action, modes) {
	return stage.pools.reduce((s, p, i) => s + p.basePower + p.serverPower * modes[action[i]].power, 0);
}
function heatAfter(heat, pool, mode) {
	return Math.max(0, heat + mode.heat - pool.cooling);
}
function solveBellman(inp) {
	const H = inp.stages.length;
	const memo = /* @__PURE__ */ new Map();
	const actions = inp.stages.map((s) => actionsOf(s, inp.modes.length));
	let checked = 0;
	const evaluate = (k, heat, action) => {
		checked++;
		const stage = inp.stages[k];
		const power = stagePower(stage, action, inp.modes);
		const after = heat.map((h, i) => heatAfter(h, stage.pools[i], inp.modes[action[i]]));
		const o = {
			action,
			power,
			heatAfter: after,
			rejected: null,
			income: 0,
			cost: 0,
			next: 0,
			total: -1e400
		};
		if (after.some((h) => h > inp.maxHeat)) o.rejected = "heat";
		else if (power > stage.supply + 1e-9) o.rejected = "power";
		if (o.rejected) return o;
		o.income = inp.income(k, action);
		o.cost = power * stage.powerPrice + stage.fixedCost;
		o.next = value(k + 1, after).value;
		o.total = o.income - o.cost + o.next;
		return o;
	};
	const pick = (options) => {
		let best = null;
		for (const o of options) if (!o.rejected && (!best || o.total > best.total + 1e-9)) best = o;
		return best;
	};
	function value(k, heat) {
		if (k === H) return {
			value: 0,
			best: null
		};
		const key = `${k}|${heat.join(",")}`;
		const known = memo.get(key);
		if (known) return known;
		const best = pick(actions[k].map((a) => evaluate(k, heat, a)));
		const res = {
			value: best ? best.total : -1e400,
			best
		};
		memo.set(key, res);
		return res;
	}
	const options = actions[0].map((a) => evaluate(0, inp.heat, a));
	const first = pick(options);
	if (!first) throw new Error("Беллман: нет ни одного допустимого набора режимов");
	const path = [first];
	while (path.length < H) {
		const next = value(path.length, path[path.length - 1].heatAfter).best;
		if (!next) break;
		path.push(next);
	}
	return {
		value: first.total,
		path,
		options,
		states: memo.size + 1,
		checked
	};
}
// src/sim/infra.ts
var isLB = (s) => !!s && SERVER_TYPES[s.type].isLB === true;
function findServer(inf, id) {
	for (const rack of inf.racks) {
		const slot = rack.slots.findIndex((s) => s?.id === id);
		if (slot >= 0) return {
			rack,
			slot,
			s: rack.slots[slot]
		};
	}
	return null;
}
function poolHeads(inf) {
	const out = [];
	for (const pool of inf.pools) {
		const f = findServer(inf, pool.id);
		if (f) out.push({
			pool,
			rack: f.rack
		});
	}
	return out;
}
var dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function poolOfRack(inf, rack) {
	const heads = poolHeads(inf);
	const own = heads.find((h) => h.rack.id === rack.id);
	if (own) return own.pool;
	let best = null;
	for (const h of heads) {
		const d = dist(h.rack.pos, rack.pos);
		if (!best || d < best.d) best = {
			pool: h.pool,
			d
		};
	}
	return best?.pool ?? null;
}
function poolOfCooler(inf, pos) {
	let best = null;
	for (const rack of inf.racks) {
		const d = dist(rack.pos, pos);
		if (!best || d < best.d) best = {
			rack,
			d
		};
	}
	return best ? poolOfRack(inf, best.rack) : null;
}
var STOPS_TARGET = ["repair", "service"];
var busyTarget = (job) => job?.started && STOPS_TARGET.includes(job.kind) ? job.target : -1;
function poolSpec(inf, pool, busy) {
	const spec = {
		id: pool.id,
		name: pool.name,
		available: false,
		cpu: 0,
		ram: 0,
		net: 0,
		throughput: 0,
		basePower: 0,
		serverPower: 0,
		cooling: 0,
		coolers: 0,
		servers: 0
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
	const byLoad = Math.floor(spec.coolers * BALANCE.coolerPower / Math.max(1, spec.serverPower));
	spec.cooling = Math.min(spec.coolers, byLoad, BALANCE.maxCooling);
	return spec;
}
function upkeepOf(inf) {
	return (inf.racks.reduce((n, r) => n + r.slots.filter((s) => s?.online).length, 0) + inf.coolers.filter((c) => c.online).length) * BALANCE.upkeep;
}
function finishJob(inf, job) {
	const f = findServer(inf, job.target);
	switch (job.kind) {
		case "server":
			if (!f) return;
			f.s.online = true;
			if (isLB(f.s)) {
				const name = [
					"A",
					"B",
					"C",
					"D"
				].find((n) => !inf.pools.some((p) => p.name === n)) ?? "?";
				inf.pools.push({
					id: f.s.id,
					name,
					heat: 0,
					mode: 0
				});
			}
			return;
		case "rack": {
			const r = inf.racks.find((k) => k.id === job.target);
			if (r) r.online = true;
			return;
		}
		case "cooler": {
			const c = inf.coolers.find((k) => k.id === job.target);
			if (c) c.online = true;
			return;
		}
		case "supply":
			inf.supply += BALANCE.supplyStep;
			return;
		case "repair":
		case "service":
			if (!f) return;
			f.s.broken = false;
			f.s.wear = 0;
			return;
		case "remove":
			if (!f) return;
			f.rack.slots[f.slot] = null;
			inf.pools = inf.pools.filter((p) => p.id !== job.target);
			return;
		case "remove-cooler":
			inf.coolers = inf.coolers.filter((c) => c.id !== job.target);
			return;
		case "remove-rack": inf.racks = inf.racks.filter((r) => r.id !== job.target);
	}
}
function advanceJobs(inf, jobs) {
	let done = null;
	const j = jobs[0];
	if (j?.started && --j.left <= 0) {
		jobs.shift();
		finishJob(inf, j);
		done = j;
	}
	if (jobs[0]) jobs[0].started = true;
	return done;
}
var clone = (v) => JSON.parse(JSON.stringify(v));
var copyInfra = (w) => clone({
	racks: w.racks,
	coolers: w.coolers,
	pools: w.pools,
	supply: w.supply
});
function projectBoundary(inf, queue, startTick, boundaryTick) {
	let at = startTick;
	while (queue[0]?.started) {
		const done = (queue[0].startedTick ?? at) + Math.round(BALANCE.installSeconds / .1);
		if (done > boundaryTick) break;
		at = done;
		advanceJobs(inf, queue);
		const next = queue[0];
		if (next) next.startedTick = at;
		if (at === boundaryTick) break;
	}
	const next = queue[0];
	if (next?.started && next.startedTick === void 0) next.startedTick = boundaryTick;
}
function projectInfra(inf, jobs, horizon, startTick = 0) {
	const cur = copyInfra(inf);
	const queue = clone(jobs);
	const out = [];
	const ticksPerSlot = Math.round(SLOT_SEC / .1);
	for (let k = 0; k < horizon; k++) {
		if (k > 0) projectBoundary(cur, queue, startTick + (k - 1) * ticksPerSlot, startTick + k * ticksPerSlot);
		out.push({
			infra: copyInfra(cur),
			busy: busyTarget(queue[0])
		});
	}
	return out;
}
// src/sim/planner.ts
function flowInput(stage, action) {
	return {
		clients: stage.clients,
		links: stage.links,
		pools: stage.pools.map((p, i) => {
			const on = p.available && MODES[action[i]].cpu > 0;
			return {
				id: p.id,
				name: p.name,
				cpu: on ? p.cpu * MODES[action[i]].cpu : 0,
				ram: on ? p.ram : 0,
				net: on ? p.net : 0,
				throughput: on ? p.throughput : 0
			};
		})
	};
}
function bellmanInput(stages, heat, solver) {
	return {
		heat,
		maxHeat: BALANCE.maxHeat,
		modes: MODES,
		stages: stages.map((s) => ({
			pools: s.pools,
			supply: s.supply,
			powerPrice: BALANCE.powerPrice,
			fixedCost: s.upkeep
		})),
		income: (k, action) => solver.solve(flowInput(stages[k], action)).total
	};
}
function makePlan(stages, heat, solver) {
	const { solved, reused } = solver;
	const bellman = solveBellman(bellmanInput(stages, heat, solver));
	const calls = {
		solved: solver.solved - solved,
		reused: solver.reused - reused
	};
	const flow = flowInput(stages[0], bellman.path[0].action);
	const result = solver.solve(flow);
	return {
		bellman,
		flow,
		result,
		limits: flowLimits(flow, result),
		...calls
	};
}
var n1 = (v) => Math.abs(v) < .05 ? "0" : v.toFixed(1);
var usd = (v) => `${v < -.05 ? "-" : ""}$${Math.abs(v).toFixed(1)}`;
var modesText = (stage, action) => stage.pools.map((p, i) => `${p.name}:${MODES[action[i]].name}`).join(" ");
function bellmanLog(stages, heat, plan) {
	const b = plan.bellman;
	const best = b.path[0];
	const cur = stages[0];
	const input = [`нагрев сейчас: ${cur.pools.map((p, i) => `${p.name}=${heat[i]}`).join(", ")} (предел ${BALANCE.maxHeat})`];
	stages.forEach((s, k) => {
		const demand = n1(s.clients.reduce((a, c) => a + c.demand, 0));
		const pools = s.pools.map((p) => p.available ? `${p.name}: серверы ${n1(p.serverPower)} кВт, охлаждение ${p.cooling > 0 ? `-${p.cooling}` : "нет"}` : `${p.name}: недоступен`);
		input.push(`k=${k} ${s.label}: спрос ${demand} (${k === 0 ? "факт" : "прогноз"}), ввод ${s.supply} кВт; ${pools.join("; ")}`);
	});
	const ok = b.options.filter((o) => !o.rejected).sort((x, y) => y.total - x.total);
	const count = (why) => b.options.filter((o) => o.rejected === why).length;
	const steps = [
		`допустимо ${ok.length} из ${b.options.length} наборов режимов; отброшено по нагреву ${count("heat")}, по питанию ${count("power")}`,
		...ok.slice(0, 5).map((o) => `${modesText(cur, o.action)}: G ${usd(o.income)} - E ${usd(o.cost)} + V ${usd(o.next)} = ${usd(o.total)}`),
		...b.options.filter((o) => o.rejected).slice(-3).map((o) => `нельзя ${modesText(cur, o.action)}: ${o.rejected === "heat" ? `нагрев станет ${Math.max(...o.heatAfter)}` : `нужно ${n1(o.power)} кВт`}`),
		`состояний ${b.states}, проверено наборов ${b.checked}; симплекс-метод: решено задач ${plan.solved}, взято из памяти ${plan.reused}`
	];
	const greedy = ok.reduce((x, y) => y.income - y.cost > x.income - x.cost + 1e-9 ? y : x, best);
	const solution = [
		...b.path.map((o, k) => `k=${k}: ${modesText(stages[k], o.action)}, доход ${usd(o.income - o.cost)}, нагрев -> ${o.heatAfter.join("/")}`),
		`V = ${usd(b.value)} за ${b.path.length} инт. Исполняется k=0, затем план пересчитается`,
		greedy === best ? "причина: этот набор лучший и сейчас, и с учётом продолжения" : `причина: ${modesText(cur, greedy.action)} сейчас выгоднее на ${usd(greedy.income - greedy.cost - best.income + best.cost)}, но продолжение хуже на ${usd(best.next - greedy.next)}`
	];
	return {
		algo: "bellman",
		title: modesText(cur, best.action),
		input,
		steps,
		solution,
		checks: [{
			text: `питание ${n1(best.power)} / ${cur.supply} кВт`,
			active: cur.supply - best.power < 1e-6
		}, ...cur.pools.map((p, i) => ({
			text: `нагрев ${p.name} после интервала ${best.heatAfter[i]} / ${BALANCE.maxHeat}`,
			active: best.heatAfter[i] >= BALANCE.maxHeat
		}))]
	};
}
var ROW_NAME = {
	C: "CPU",
	M: "RAM",
	B: "сеть",
	L: "балансир"
};
function simplexLog(plan) {
	const { flow } = plan;
	const { result, steps } = traceFlow(flow);
	const cName = (id) => flow.clients.find((c) => String(c.id) === id)?.name ?? id;
	const pName = (id) => flow.pools.find((p) => String(p.id) === id)?.name ?? id;
	const flowName = (key) => {
		const [, c, p] = key.split(":");
		return `${cName(c)}->${pName(p)}`;
	};
	const varName = (v) => {
		if (v.startsWith("x:")) return flowName(v);
		const [, kind, id] = v.split(":");
		return kind === "D" ? `остаток спроса ${cName(id)}` : `запас ${ROW_NAME[kind]} ${pName(id)}`;
	};
	const flows = (x) => Object.entries(x).filter(([k, v]) => k.startsWith("x:") && v > 1e-6).map(([k, v]) => `${flowName(k)} ${n1(v)}`).join(", ") || "нет";
	const zero = idlePenalty(flow);
	const input = flow.clients.map((c) => {
		const to = flow.links.filter(([id]) => id === c.id).map(([, p]) => pName(String(p)));
		return `${c.name}: D ${n1(c.demand)}, p $${c.price}, q $${c.penalty}, CPU/RAM/сеть ${c.cpu}/${c.ram}/${c.net}, пулы: ${to.join("+") || "нет связи"}`;
	});
	if (input.length === 0) input.push("клиентов в этом интервале нет");
	for (const p of flow.pools) input.push(`пул ${p.name}: CPU ${n1(p.cpu)}, RAM ${n1(p.ram)}, сеть ${n1(p.net)}, балансир ${p.throughput}`);
	return {
		algo: "simplex",
		title: `G ${usd(result.total)}, потоков ${Object.keys(result.x).length}`,
		input,
		steps: [
			`старт: базис из запасов, потоки нулевые, G = ${usd(-zero)}`,
			...steps.map((s) => `${s.iteration}. входит ${varName(s.entering)}, выходит ${varName(s.leaving)}, шаг ${s.theta.toFixed(2)}, G = ${usd(-s.objective - zero)}; потоки: ${flows(s.values ?? {})}`),
			"улучшающих переменных больше нет: решение оптимально"
		],
		solution: [...flow.clients.map((c) => {
			const parts = flow.pools.map((p) => `${p.name} ${n1(result.x[flowKey(c.id, p.id)] ?? 0)}`);
			return `${c.name}: ${n1(result.served[c.id])} из ${n1(c.demand)} (${parts.join(", ")})`;
		}), `G = оплата ${usd(result.revenue)} - потери ${usd(result.penalty)} = ${usd(result.total)}, итераций ${result.iterations}`],
		checks: flowLimits(flow, result).filter((l) => l.limit > 0).map((l) => ({
			text: `${l.label}: ${n1(l.used)} / ${n1(l.limit)}${l.active ? "" : `, свободно ${n1(l.limit - l.used)}`}`,
			active: l.active
		}))
	};
}
// src/sim/Simulation.ts
/**
* Версия правил симуляции. Сервер переигрывает забеги той же версией,
* поэтому при ЛЮБОМ изменении логики или баланса её надо поднять (и пересобрать server/vendor/sim.js).
*/
var SIM_VERSION = "2026.12.24-8";
var TICK = .1;
var SLOT_TICKS = Math.round(SLOT_SEC / TICK);
var STATE_VERSION = 4;
var RECORDED = [
	"orderServer",
	"orderRack",
	"orderCooler",
	"orderSupply",
	"orderRepair",
	"orderRemove",
	"orderRemoveCooler",
	"orderRemoveRack",
	"acceptOffer",
	"declineOffer",
	"connect",
	"disconnect",
	"surrender"
];
var ORDER_ERROR_TEXT = {
	money: "Не хватает денег",
	power: "Не хватает питания: расширь ввод",
	occupied: "Место занято",
	"rack-not-empty": "Сначала сними оборудование со стойки",
	limit: "Больше нельзя",
	pools: `Пулов может быть не больше ${BALANCE.maxPools}`,
	queue: `Очередь работ заполнена (${BALANCE.maxJobs})`,
	busy: "Работа уже запланирована",
	healthy: "Сервер как новый",
	missing: "Здесь это сделать нельзя",
	"game-over": "Игра окончена"
};
var emptyDay = () => ({
	revenue: 0,
	penalty: 0,
	power: 0,
	upkeep: 0,
	demand: 0,
	served: 0
});
var CLIENT_NAMES = {
	web: [
		"ПиццаБот",
		"ТапокМаркет",
		"БлогоЛента",
		"Книжкин",
		"Фермер24",
		"ЧайникОнлайн",
		"СоседиЧат",
		"ЛапшаЭкспресс"
	],
	compute: [
		"КодРевью",
		"ПогодаТут",
		"ШахматыПро",
		"ГеоКвест",
		"СловоДня",
		"ДжунСтарт"
	],
	video: [
		"СтримКот",
		"КиноКот",
		"ТурникТВ",
		"ГрибнойСезон",
		"МемоХаб",
		"ВелоКарта"
	]
};
var OFFER_PLAN = [
	["compute", "web"],
	["video", "compute"],
	["web", "video"],
	["compute", "video"],
	["web", "compute"],
	["video", "web"]
];
var SHARE_TIERS = [
	{
		share: .7,
		priceK: .92
	},
	{
		share: .8,
		priceK: 1
	},
	{
		share: .9,
		priceK: 1.12
	}
];
var FINAL_NAME = "ГосОблако";
var r1 = (v) => Math.round(v * 10) / 10;
var validPos = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
var money = (v) => `${v < 0 ? "-" : "+"}$${Math.abs(Math.round(v))}`;
function slotLabel(daySlot) {
	const from = (8 + daySlot * 4) % 24;
	return `${String(from).padStart(2, "0")}-${String(from + 4).padStart(2, "0")}ч`;
}
var Simulation = class Simulation {
	money = BALANCE.startMoney;
	racks = [];
	coolers = [];
	pools = [];
	supply = BALANCE.startSupply;
	jobs = [];
	offers = [];
	contracts = [];
	links = [];
	news = [];
	algoLog = [];
	slot = 0;
	ticks = 0;
	gameOver = false;
	finished = false;
	bankrupt = false;
	victory = false;
	plan;
	planned;
	demandNow = {};
	today = emptyDay();
	renewed = 0;
	lost = 0;
	peakServed = 0;
	totalDemand = 0;
	totalServed = 0;
	nextId = 1;
	logId = 1;
	rngState = 1;
	out = [];
	solver = new FlowSolver();
	seed = 1;
	start;
	actions = [];
	acc = 0;
	replaying = false;
	constructor(start, seed = Date.now()) {
		this.seed = seed >>> 0 || 1;
		this.rngState = this.seed;
		this.start = {
			rack: { ...start.rack },
			cooler: { ...start.cooler }
		};
		this.wrapRecorded();
		const rack = this.addRack(start.rack, true);
		const lb = this.newServer("lb", true);
		rack.slots[0] = lb;
		rack.slots[1] = this.newServer("basic", true);
		this.pools.push({
			id: lb.id,
			name: "A",
			heat: 0,
			mode: 0
		});
		this.coolers.push({
			id: this.nextId++,
			pos: { ...start.cooler },
			online: true
		});
		const first = this.sign(this.makeOffer("web", {
			name: "КотоФото",
			size: PROFILES.web.size,
			tier: 0
		}), 1);
		this.links.push({
			contract: first.id,
			pool: lb.id,
			readyAt: 0,
			closeAt: null
		});
		this.addNews("info", `Клиент ${FINAL_NAME} ищет подрядчика: письмо придёт утром дня ${BALANCE.finalOfferDay}. Стартового пула ему не хватит.`);
		this.morningOffers();
		this.beginInterval();
	}
	wrapRecorded() {
		const self = this;
		for (const name of RECORDED) {
			const orig = self[name].bind(this);
			self[name] = (...args) => {
				if (!this.replaying && !this.gameOver) this.actions.push([
					this.ticks,
					name,
					JSON.parse(JSON.stringify(args))
				]);
				return orig(...args);
			};
		}
	}
	replayData() {
		return {
			version: SIM_VERSION,
			seed: this.seed,
			start: this.start,
			ticks: this.ticks,
			actions: this.actions
		};
	}
	static replay(r, maxTicks = 1e400) {
		if (r.version !== "2026.12.24-8") throw new Error("version");
		if (!Number.isInteger(r.ticks) || r.ticks < 0 || r.ticks > maxTicks) throw new Error("ticks");
		const sim = new Simulation(r.start, r.seed);
		sim.replaying = true;
		const self = sim;
		let i = 0;
		for (let t = 0; t <= r.ticks; t++) {
			while (i < r.actions.length && r.actions[i][0] === t) {
				const [, name, args] = r.actions[i++];
				if (!RECORDED.includes(name)) throw new Error("action");
				self[name](...Array.isArray(args) ? args : []);
			}
			if (i < r.actions.length && r.actions[i][0] < t) throw new Error("order");
			if (t < r.ticks && !sim.gameOver) sim.tick();
		}
		if (i !== r.actions.length) throw new Error("order");
		sim.replaying = false;
		return sim;
	}
	toState() {
		const skip = [
			"out",
			"solver",
			"plan"
		];
		return {
			...JSON.parse(JSON.stringify(this, (k, v) => skip.includes(k) ? void 0 : v)),
			version: STATE_VERSION
		};
	}
	static fromState(state) {
		if (!state || state.version !== STATE_VERSION) return null;
		const sim = new Simulation({
			rack: {
				x: 0,
				y: 0
			},
			cooler: {
				x: 0,
				y: 0
			}
		});
		const rest = { ...state };
		delete rest.version;
		Object.assign(sim, rest);
		sim.replaying = false;
		sim.out = [];
		sim.plan = sim.computePlan().plan;
		return sim;
	}
	step(dt) {
		if (this.gameOver || dt <= 0) return;
		this.acc += dt;
		while (this.acc >= TICK) {
			this.acc -= TICK;
			this.tick();
			if (this.gameOver) return;
		}
	}
	tick() {
		this.ticks++;
		const job = this.jobs[0];
		if (job?.started && job.startedTick !== void 0 && this.ticks - job.startedTick >= Math.round(BALANCE.installSeconds / .1)) {
			this.finishWork();
			this.push("interval", "");
			this.startQuickWork();
		}
		if (this.ticks % SLOT_TICKS !== 0) return;
		this.endInterval(job?.id);
		if (!this.gameOver) this.beginInterval();
	}
	get time() {
		return this.ticks * TICK;
	}
	get day() {
		return Math.floor(this.slot / BALANCE.slotsPerDay) + 1;
	}
	get daySlot() {
		return this.slot % BALANCE.slotsPerDay;
	}
	get slotProgress() {
		return this.ticks % SLOT_TICKS / SLOT_TICKS;
	}
	get hour() {
		return (this.time / BALANCE.dayLengthSec * 24 + 8) % 24;
	}
	drainEvents() {
		const e = this.out;
		this.out = [];
		return e;
	}
	beginInterval() {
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
			contracts: this.contracts.map((c) => ({ ...c }))
		};
		const { plan, stages, heat } = this.computePlan();
		this.plan = plan;
		plan.flow.pools.forEach((p, i) => {
			const pool = this.pools.find((k) => k.id === p.id);
			if (pool) pool.mode = plan.bellman.path[0].action[i];
		});
		this.logAlgo(simplexLog(plan));
		this.logAlgo(bellmanLog(stages, heat, plan));
		this.push("interval", "");
	}
	computePlan() {
		const stages = this.stages(this.planned);
		const heat = stages[0].pools.map((p) => this.planned.pools.find((k) => k.id === p.id)?.heat ?? 0);
		return {
			plan: makePlan(stages, heat, this.solver),
			stages,
			heat
		};
	}
	stages(w) {
		const horizon = projectInfra(w, w.jobs, BALANCE.horizon, this.slot * SLOT_TICKS);
		const pools = /* @__PURE__ */ new Map();
		for (const h of horizon) for (const p of h.infra.pools) pools.set(p.id, p.name);
		return horizon.map(({ infra, busy }, k) => {
			const slot = this.slot + k;
			const day = Math.floor(slot / BALANCE.slotsPerDay) + 1;
			const daySlot = slot % BALANCE.slotsPerDay;
			const active = w.contracts.filter((c) => c.day === day);
			const clients = active.map((c) => ({
				id: c.id,
				name: c.name,
				demand: k === 0 ? this.demandNow[c.id] ?? 0 : r1(this.forecast(c, daySlot)),
				price: c.price,
				penalty: c.penalty,
				cpu: PROFILES[c.profile].cpu,
				ram: PROFILES[c.profile].ram,
				net: PROFILES[c.profile].net
			}));
			const open = (l) => l.readyAt <= slot && (l.closeAt === null || l.closeAt > slot);
			return {
				label: `день ${day} ${slotLabel(daySlot)}`,
				supply: infra.supply,
				upkeep: upkeepOf(infra),
				pools: [...pools].map(([id, name]) => poolSpec(infra, {
					id,
					name
				}, busy)),
				clients,
				links: w.links.filter((l) => open(l) && active.some((c) => c.id === l.contract)).map((l) => [l.contract, l.pool])
			};
		});
	}
	endInterval(startingJobId) {
		const { plan } = this;
		const best = plan.bellman.path[0];
		let demand = 0;
		let served = 0;
		for (const c of this.contracts) {
			const d = this.demandNow[c.id];
			if (d === void 0) continue;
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
		const share = (c) => `${c.name} ${Math.round(this.shareOf(c) * 100)}% (норма ${Math.round(c.minShare * 100)}%)`;
		const fact = [
			`обработано ${r1(served)} из ${r1(demand)}, потеряно ${r1(demand - served)}, итог ${money(plan.result.total - best.cost)}`,
			`нагрев: ${this.pools.map((p) => `${p.name}=${p.heat} (${BALANCE.heatTemp[p.heat]}°C)`).join(", ")}`,
			`контракты за день: ${this.contracts.filter((c) => c.demandSum > 0).map(share).join(", ") || "нет"}`
		];
		for (const e of this.algoLog) if (e.day === this.day && e.slot === this.daySlot) e.fact = fact;
		const job = this.jobs[0];
		if (job?.started && job.id === startingJobId && job.startedTick === void 0) this.finishWork();
		this.startQuickWork();
		const dayDone = this.daySlot === BALANCE.slotsPerDay - 1;
		if (dayDone) this.endDay();
		if (this.gameOver) return;
		this.slot++;
		if (dayDone) {
			this.push("new-day", `День ${this.day} из ${BALANCE.runDays}`);
			this.morningOffers();
		}
	}
	wearPool(pool, mode, busy) {
		if (mode === 0) return;
		const rate = BALANCE.modeWear[mode] + BALANCE.heatWear[pool.heat];
		for (const rack of this.racks) {
			if (poolOfRack(this, rack)?.id !== pool.id) continue;
			for (const s of rack.slots) {
				if (!s || isLB(s) || !s.online || s.broken || s.id === busy) continue;
				s.wear = Math.min(100, s.wear + rate * s.fragility);
				if (s.wear < 100) continue;
				s.broken = true;
				this.push("warning", `Сломался ${SERVER_TYPES[s.type].name} в пуле ${pool.name}`);
			}
		}
	}
	finishWork() {
		const j = this.jobs[0];
		const refund = j?.started && j.left <= 1 ? this.refundOf(j) : 0;
		const done = advanceJobs(this, this.jobs);
		if (!done) return;
		this.money += refund;
		this.links = this.links.filter((l) => this.pools.some((p) => p.id === l.pool));
		this.push("info", `Готово: ${done.label}${refund > 0 ? ` (+$${refund})` : ""}`);
	}
	endDay() {
		const { rent, today: t } = this;
		const net = t.revenue - t.penalty - t.power - t.upkeep - rent;
		this.addNews("report", `Итог дня: оплата $${Math.round(t.revenue)}, потери по договорам $${Math.round(t.penalty)}, электричество $${Math.round(t.power)}, обслуживание $${Math.round(t.upkeep)}, аренда $${rent}. Всего ${money(net)}. Обработано ${Math.round(this.todayShare * 100)}%.`);
		this.today = emptyDay();
		if (this.money < rent) {
			this.gameOver = true;
			this.bankrupt = true;
			this.push("bankrupt", `Банкротство: нечем заплатить аренду $${rent}`);
			return;
		}
		this.money -= rent;
		this.push("info", `Списана аренда: $${rent}`);
		const last = this.day >= BALANCE.runDays;
		this.contracts = this.contracts.filter((c) => c.day !== this.day || this.renew(c, last));
		const before = this.offers.length;
		this.offers = this.offers.filter((o) => o.expiresDay > this.day);
		if (this.offers.length < before) this.push("info", "Письмо без ответа: клиент ушёл");
		if (last) {
			this.gameOver = true;
			this.finished = true;
			this.push("finished", this.victory ? `${FINAL_NAME} продлил контракт: победа!` : "Последний день закончен");
		}
	}
	renew(c, last) {
		const share = this.shareOf(c);
		if (share + 1e-9 < c.minShare) {
			this.lost++;
			this.links = this.links.filter((l) => l.contract !== c.id);
			this.push("contract-bad", `${c.name} не продлил контракт`);
			this.addNews("info", `${c.name} ушёл: обработано ${Math.floor(share * 100)}% при норме ${Math.round(c.minShare * 100)}%.`);
			return false;
		}
		this.renewed++;
		this.push("contract-ok", `${c.name} продлил контракт`);
		if (c.final && last && this.money > 0) this.victory = true;
		c.renewals++;
		c.lastShare = share;
		c.day++;
		c.size *= BALANCE.clientGrowth;
		c.demandSum = c.servedSum = 0;
		return true;
	}
	get rent() {
		return BALANCE.rentBase + BALANCE.rentPerRack * this.racks.length;
	}
	shareOf(c) {
		return c.demandSum > 0 ? c.servedSum / c.demandSum : 1;
	}
	forecast(c, daySlot) {
		return c.size * BALANCE.dayCurve[daySlot];
	}
	morningOffers() {
		if (this.day === BALANCE.finalOfferDay) {
			const p = PROFILES.compute;
			this.offers.push({
				id: this.nextId++,
				name: FINAL_NAME,
				profile: "compute",
				size: BALANCE.finalSize,
				price: p.price,
				penalty: r1(p.price * BALANCE.penaltyShare),
				minShare: BALANCE.finalMinShare,
				startDay: BALANCE.runDays,
				expiresDay: BALANCE.runDays - 1,
				final: true
			});
			this.push("mail", `${FINAL_NAME}: финальный контракт`);
			const peak = r1(BALANCE.finalSize * Math.max(...BALANCE.dayCurve));
			this.addNews("forecast", `${FINAL_NAME} начнёт работу утром дня ${BALANCE.runDays}. Вечерний пик: ${peak} единиц вычислений за интервал.`);
		}
		for (const profile of OFFER_PLAN[this.day - 1] ?? []) {
			const o = this.makeOffer(profile);
			this.offers.push(o);
			this.push("mail", `Письмо от ${o.name}`);
		}
	}
	makeOffer(profile, fixed) {
		const p = PROFILES[profile];
		const used = new Set([...this.contracts, ...this.offers].map((c) => c.name));
		const names = CLIENT_NAMES[profile].filter((n) => !used.has(n));
		const pick = names[Math.floor(this.rand() * names.length)];
		const rolled = Math.floor(this.rand() * SHARE_TIERS.length);
		const tier = SHARE_TIERS[fixed?.tier ?? rolled];
		const size = p.size * (1 + BALANCE.offerGrowth * (this.day - 1)) * (.85 + this.rand() * .3);
		const price = r1(p.price * tier.priceK * (.92 + this.rand() * .16));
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
			final: false
		};
	}
	sign(o, day) {
		const { id, name, profile, size, price, penalty, minShare, final } = o;
		const c = {
			id,
			name,
			profile,
			size,
			price,
			penalty,
			minShare,
			final,
			day,
			renewals: 0,
			demandSum: 0,
			servedSum: 0,
			lastShare: null,
			earned: 0,
			penalties: 0
		};
		this.contracts.push(c);
		return c;
	}
	acceptOffer(id) {
		const o = this.offers.find((k) => k.id === id);
		if (!o || this.gameOver) return false;
		this.offers = this.offers.filter((k) => k !== o);
		const day = o.startDay ?? this.day + 1;
		this.sign(o, day);
		this.push("info", `${o.name}: контракт с дня ${day}`);
		return true;
	}
	declineOffer(id) {
		this.offers = this.offers.filter((o) => o.id !== id);
	}
	portsUsed(pool) {
		return this.links.filter((l) => l.pool === pool).length;
	}
	linkState(contract, pool) {
		const l = this.links.find((k) => k.contract === contract && k.pool === pool);
		if (!l) return "none";
		if (l.closeAt !== null) return "closing";
		return l.readyAt > this.slot ? "pending" : "active";
	}
	connect(contract, pool) {
		if (this.gameOver) return "Игра окончена";
		if (!this.contracts.some((c) => c.id === contract)) return "Клиент уже ушёл";
		if (!this.pools.some((p) => p.id === pool)) return "Нет такого пула";
		if (this.linkState(contract, pool) !== "none") return "Порт ещё занят этим клиентом";
		if (this.portsUsed(pool) >= BALANCE.lbPorts) return "Нет свободных портов";
		this.links.push({
			contract,
			pool,
			readyAt: this.slot + 1 + BALANCE.linkSlots,
			closeAt: null
		});
		return null;
	}
	disconnect(contract, pool) {
		if (this.gameOver) return "Игра окончена";
		const l = this.links.find((k) => k.contract === contract && k.pool === pool);
		if (!l) return "Нет такого подключения";
		if (l.readyAt > this.slot) this.links = this.links.filter((k) => k !== l);
		else l.closeAt = this.slot + 1;
		return null;
	}
	get plannedSupply() {
		return this.supply + this.jobs.filter((j) => j.kind === "supply").length * BALANCE.supplyStep;
	}
	idlePower() {
		let p = this.coolers.length * BALANCE.coolerDraw;
		for (const r of this.racks) for (const s of r.slots) if (s) p += idleDraw(s.type);
		return p;
	}
	canOrder(cost, extraIdle = 0) {
		if (this.gameOver) return "game-over";
		if (this.jobs.length >= BALANCE.maxJobs) return "queue";
		if (extraIdle > 0 && this.idlePower() + extraIdle > this.plannedSupply + 1e-9) return "power";
		if (this.money < cost) return "money";
		return null;
	}
	addJob(kind, target, label, total) {
		this.jobs.push({
			id: this.nextId++,
			kind,
			target,
			label,
			total,
			left: total,
			started: false
		});
		this.startQuickWork();
	}
	startQuickWork() {
		const job = this.jobs[0];
		if (job && job.startedTick === void 0) {
			job.started = true;
			job.startedTick = this.ticks;
		}
	}
	jobFor(target) {
		return this.jobs.find((j) => j.target === target);
	}
	orderServer(type, rack, slot) {
		const r = this.racks[rack];
		if (!Object.hasOwn(SERVER_TYPES, type) || !r) return "missing";
		if (this.jobFor(r.id)?.kind === "remove-rack") return "busy";
		if (r.slots[slot] !== null) return "occupied";
		const t = SERVER_TYPES[type];
		if (t.isLB) {
			if (r.slots.some(isLB)) return "occupied";
			if (this.racks.flatMap((k) => k.slots).filter(isLB).length >= BALANCE.maxPools) return "pools";
		}
		const err = this.canOrder(t.cost, idleDraw(type));
		if (err) return err;
		this.money -= t.cost;
		const s = this.newServer(type, false);
		r.slots[slot] = s;
		this.addJob("server", s.id, `монтаж ${t.name}`, BALANCE.installSlots);
		return null;
	}
	orderRack(pos) {
		if (!validPos(pos)) return "missing";
		if (this.racks.length >= BALANCE.maxRacks) return "limit";
		const err = this.canOrder(BALANCE.rackCost);
		if (err) return err;
		this.money -= BALANCE.rackCost;
		this.addJob("rack", this.addRack(pos, false).id, "сборка стойки", BALANCE.installSlots);
		return null;
	}
	orderCooler(pos) {
		if (!validPos(pos)) return "missing";
		if (this.coolers.length >= BALANCE.maxCoolers) return "limit";
		const err = this.canOrder(BALANCE.coolerCost, BALANCE.coolerDraw);
		if (err) return err;
		this.money -= BALANCE.coolerCost;
		const c = {
			id: this.nextId++,
			pos: {
				x: pos.x,
				y: pos.y
			},
			online: false
		};
		this.coolers.push(c);
		this.addJob("cooler", c.id, "монтаж кондиционера", BALANCE.installSlots);
		return null;
	}
	orderSupply() {
		if (this.plannedSupply >= BALANCE.maxSupply) return "limit";
		const err = this.canOrder(BALANCE.supplyStepCost);
		if (err) return err;
		this.money -= BALANCE.supplyStepCost;
		this.addJob("supply", 0, `ввод +${BALANCE.supplyStep} кВт`, BALANCE.supplySlots);
		return null;
	}
	repairCost(s) {
		return Math.round(SERVER_TYPES[s.type].cost * (s.broken ? BALANCE.repairCostShare : BALANCE.serviceCostShare));
	}
	orderRepair(serverId) {
		const s = findServer(this, serverId)?.s;
		if (!s || !s.online || isLB(s)) return "missing";
		if (this.jobFor(serverId)) return "busy";
		if (!s.broken && s.wear < 1) return "healthy";
		const cost = this.repairCost(s);
		const err = this.canOrder(cost);
		if (err) return err;
		this.money -= cost;
		const kind = s.broken ? "repair" : "service";
		this.addJob(kind, serverId, `${s.broken ? "ремонт" : "обслуживание"} ${SERVER_TYPES[s.type].name}`, BALANCE.repairSlots);
		return null;
	}
	sellPrice(s) {
		return Math.round(SERVER_TYPES[s.type].cost * BALANCE.sellRefund * (s.broken ? .5 : 1));
	}
	refundOf(j) {
		if (j.kind === "remove-cooler") return Math.round(BALANCE.coolerCost * BALANCE.sellRefund);
		if (j.kind === "remove-rack") return Math.round(BALANCE.rackCost * BALANCE.sellRefund);
		const s = j.kind === "remove" ? findServer(this, j.target)?.s : void 0;
		return s ? this.sellPrice(s) : 0;
	}
	orderRemove(serverId) {
		const s = findServer(this, serverId)?.s;
		if (!s || !s.online) return "missing";
		if (this.jobFor(serverId)) return "busy";
		const err = this.canOrder(0);
		if (err) return err;
		this.addJob("remove", serverId, `демонтаж ${SERVER_TYPES[s.type].name}`, BALANCE.removeSlots);
		return null;
	}
	orderRemoveCooler(coolerId) {
		const c = this.coolers.find((k) => k.id === coolerId);
		if (!c || !c.online) return "missing";
		if (this.jobFor(coolerId)) return "busy";
		const err = this.canOrder(0);
		if (err) return err;
		this.addJob("remove-cooler", coolerId, "демонтаж кондиционера", BALANCE.removeSlots);
		return null;
	}
	orderRemoveRack(rackId) {
		const rack = this.racks.find((r) => r.id === rackId);
		if (!rack || !rack.online) return "missing";
		if (this.jobFor(rackId)) return "busy";
		if (rack.slots.some(Boolean)) return "rack-not-empty";
		const err = this.canOrder(0);
		if (err) return err;
		this.addJob("remove-rack", rackId, "демонтаж стойки", BALANCE.removeSlots);
		return null;
	}
	surrender() {
		if (this.gameOver) return;
		this.gameOver = true;
		this.finished = true;
		this.push("finished", "Игра закончена досрочно");
	}
	rackPool(rack) {
		return poolOfRack(this, this.racks[rack]);
	}
	poolAt(pos) {
		return poolOfCooler(this, pos);
	}
	spec(pool) {
		return poolSpec(this, pool, busyTarget(this.jobs[0]));
	}
	isBusy(id) {
		return busyTarget(this.jobs[0]) === id;
	}
	isWorking(s) {
		return !!s && s.online && !s.broken && !this.isBusy(s.id);
	}
	poolLoad(pool) {
		const get = (kind) => {
			const l = this.plan.limits.find((k) => k.kind === kind && k.id === pool.id);
			return {
				used: l?.used ?? 0,
				limit: l?.limit ?? 0
			};
		};
		return {
			cpu: get("cpu"),
			ram: get("ram"),
			net: get("net"),
			throughput: get("throughput")
		};
	}
	poolUtil(pool) {
		return Math.max(0, ...Object.values(this.poolLoad(pool)).map((l) => l.limit > 0 ? l.used / l.limit : 0));
	}
	flow(contract, pool) {
		return this.plan.result.x[flowKey(contract, pool)] ?? 0;
	}
	served(contract) {
		return this.plan.result.served[contract] ?? 0;
	}
	get demandTotal() {
		return Object.values(this.demandNow).reduce((a, b) => a + b, 0);
	}
	get servedTotal() {
		return Object.values(this.plan.result.served).reduce((a, b) => a + b, 0);
	}
	get powerNow() {
		return this.plan.bellman.path[0].power;
	}
	get netNow() {
		return this.plan.result.total - this.plan.bellman.path[0].cost;
	}
	get todayShare() {
		return this.today.demand > 0 ? this.today.served / this.today.demand : 1;
	}
	get totalShare() {
		return this.totalDemand > 0 ? this.totalServed / this.totalDemand : 1;
	}
	get equipmentValue() {
		let v = this.racks.length * BALANCE.rackCost + this.coolers.length * BALANCE.coolerCost;
		for (const r of this.racks) for (const s of r.slots) if (s) v += SERVER_TYPES[s.type].cost;
		return v;
	}
	get netWorth() {
		return Math.max(0, this.money + this.equipmentValue * .5);
	}
	result() {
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
			victory: this.victory
		};
	}
	advice() {
		const rackWith = (f) => this.racks.findIndex((r) => r.slots.some((s) => !!s && f(s) && !this.jobFor(s.id)));
		const broken = rackWith((s) => s.broken);
		if (broken >= 0) return {
			level: "bad",
			text: `Сломан сервер в стойке ${broken + 1}: подойди и нажми E`
		};
		const unlinked = this.contracts.find((c) => !this.links.some((l) => l.contract === c.id && l.closeAt === null));
		if (unlinked) return {
			level: unlinked.day <= this.day ? "bad" : "warn",
			text: `${unlinked.name} не подключён: кликни по балансировщику и займи порт`
		};
		const lossy = this.contracts.map((c) => ({
			c,
			miss: (this.demandNow[c.id] ?? 0) - this.served(c.id)
		})).filter((k) => k.miss > .05).sort((a, b) => b.miss - a.miss)[0];
		if (lossy) return {
			level: "bad",
			text: `${lossy.c.name} теряет ${r1(lossy.miss)} запр.: ${this.lossReason(lossy.c)}`
		};
		const hot = this.pools.find((p) => p.heat >= BALANCE.maxHeat);
		if (hot) return {
			level: "warn",
			text: `Пул ${hot.name} на пределе нагрева: мощные режимы закрыты, пока не остынет`
		};
		const worn = rackWith((s) => s.wear >= 75);
		if (worn >= 0) return {
			level: "warn",
			text: `Сервер в стойке ${worn + 1} скоро сломается: клик по нему — обслужить`
		};
		if (this.offers.length > 0) return {
			level: "info",
			text: `Писем: ${this.offers.length}. Подойди к столу и нажми E`
		};
		return null;
	}
	lossReason(c) {
		const mine = this.links.filter((l) => l.contract === c.id && l.readyAt <= this.slot);
		if (mine.length === 0) return "канал ещё настраивается";
		const names = {
			cpu: "CPU",
			ram: "RAM",
			net: "сеть",
			throughput: "балансир"
		};
		const full = [];
		for (const l of mine) {
			const pool = this.pools.find((p) => p.id === l.pool);
			if (!pool) continue;
			const load = this.poolLoad(pool);
			if (load.cpu.limit <= 0) full.push(`пул ${pool.name} не работает`);
			for (const k of Object.keys(names)) if (load[k].limit > 0 && load[k].limit - load[k].used < 1e-6) full.push(`${names[k]} пула ${pool.name}`);
		}
		return full.length ? `предел: ${full.join(", ")}` : "ресурсы заняты";
	}
	logAlgo(e) {
		this.algoLog.unshift({
			...e,
			id: this.logId++,
			day: this.day,
			slot: this.daySlot,
			fact: []
		});
		if (this.algoLog.length > 24) this.algoLog.length = 24;
	}
	addNews(kind, text) {
		this.news.unshift({
			day: this.day,
			kind,
			text
		});
		if (this.news.length > 40) this.news.length = 40;
	}
	rand() {
		let t = this.rngState = this.rngState + 0x6d2b79f5 >>> 0;
		t = Math.imul(t ^ t >>> 15, t | 1);
		t ^= t + Math.imul(t ^ t >>> 7, t | 61);
		return ((t ^ t >>> 14) >>> 0) / 4294967296;
	}
	newServer(type, online) {
		return {
			id: this.nextId++,
			type,
			online,
			broken: false,
			wear: 0,
			fragility: .75 + this.rand() * .5
		};
	}
	addRack(pos, online) {
		const r = {
			id: this.nextId++,
			pos: {
				x: pos.x,
				y: pos.y
			},
			online,
			slots: new Array(BALANCE.rackSlots).fill(null)
		};
		this.racks.push(r);
		return r;
	}
	push(kind, text) {
		this.out.push({
			kind,
			text
		});
	}
};
function idleDraw(type) {
	const t = SERVER_TYPES[type];
	return t.power * (t.isLB ? 1 : MODES[0].power);
}
export { ORDER_ERROR_TEXT, SIM_VERSION, Simulation, TICK, slotLabel };
