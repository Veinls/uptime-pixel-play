import Phaser from 'phaser';
import { BALANCE, FONT, GAME_H, GAME_W, PROFILES } from '../config';
import { slotLabel, type Contract, type Offer, type Simulation } from '../sim/Simulation';
import { forecastNextInterval } from '../sim/forecast';

export type Tab = 'inbox' | 'contracts' | 'forecast' | 'log' | 'news' | 'help';

const W = 680;
const H = 410;
const X = (GAME_W - W) / 2;
const Y = (GAME_H - H) / 2 - 10;

const C = {
  text: '#e6edf3',
  dim: '#7d8799',
  faint: '#4b5263',
  good: '#3ef07a',
  warn: '#ffd23f',
  bad: '#ff4d4d',
  accent: '#7cf0ff',
};

const pct = (v: number) => `${Math.round(v * 100)}%`;

function wrap(s: string, width: number): string {
  const out: string[] = [];
  let line = '';
  for (const word of s.split(' ')) {
    if ((line + ' ' + word).trim().length > width) {
      out.push(line.trim());
      line = word;
    } else {
      line += ' ' + word;
    }
  }
  if (line.trim()) out.push(line.trim());
  return out.join('\n');
}

export class Laptop {
  private root: Phaser.GameObjects.Container;
  private body: Phaser.GameObjects.Container;
  private tabs: Record<Tab, Phaser.GameObjects.Text>;
  private timeHint: Phaser.GameObjects.Text;
  private tab: Tab = 'inbox';
  private signature = '';
  private logSel = 0;
  private logPage = 0;
  private forecastPage = 0;
  private contractPage = 0;
  private inboxPage = 0;
  isOpen = false;

  constructor(
    private scene: Phaser.Scene,
    private sim: () => Simulation,
    private onAction: (text: string, kind: 'good' | 'info') => void,
    private isPaused: () => boolean,
  ) {
    this.root = scene.add.container(0, 0).setDepth(40).setVisible(false);
    this.body = scene.add.container(0, 0);

    const shade = scene.add.rectangle(0, 0, GAME_W, GAME_H, 0x000000, 0.55).setOrigin(0).setInteractive();
    const frame = scene.add.rectangle(X - 6, Y - 6, W + 12, H + 12, 0x2b3442).setOrigin(0);
    const panel = scene.add.rectangle(X, Y, W, H, 0x0f1420).setOrigin(0);
    const titleBar = scene.add.rectangle(X, Y, W, 28, 0x1f3f7a).setOrigin(0);
    const title = this.text(X + 12, Y + 10, 'НОУТБУК', 8, C.text);
    this.timeHint = this.text(X + 140, Y + 10, '', 8, C.warn);
    const hint = this.text(X + W - 220, Y + 10, 'E / Esc — закрыть', 8, C.dim);
    const close = this.button(X + W - 34, Y + 6, 'X', () => this.close(), '#3a1f2a');

    this.tabs = {
      inbox: this.button(X + 12, Y + 40, '', () => this.setTab('inbox')),
      contracts: this.button(X + 136, Y + 40, '', () => this.setTab('contracts')),
      forecast: this.button(X + 276, Y + 40, 'Прогноз', () => this.setTab('forecast')),
      log: this.button(X + 362, Y + 40, 'Журнал', () => this.setTab('log')),
      news: this.button(X + 440, Y + 40, 'Сводки', () => this.setTab('news')),
      help: this.button(X + 518, Y + 40, 'Справка', () => this.setTab('help')),
    };

    this.root.add([shade, frame, panel, titleBar, title, this.timeHint, hint, close, ...Object.values(this.tabs), this.body]);
  }

  open(tab?: Tab) {
    this.isOpen = true;
    if (tab) this.tab = tab;
    else this.tab = this.sim().offers.length > 0 ? 'inbox' : 'contracts';
    this.root.setVisible(true);
    this.timeHint.setText(this.isPaused() ? 'ПАУЗА · ПРОБЕЛ' : 'ВРЕМЯ ИДЁТ · ПРОБЕЛ');
    this.signature = '';
    this.render();
  }

  close() {
    this.isOpen = false;
    this.root.setVisible(false);
  }

  update() {
    if (this.isOpen) {
      this.timeHint.setText(this.isPaused() ? 'ПАУЗА · ПРОБЕЛ' : 'ВРЕМЯ ИДЁТ · ПРОБЕЛ');
      this.render();
    }
  }

  private setTab(tab: Tab) {
    this.tab = tab;
    this.signature = '';
    this.render();
  }

  private render() {
    const sim = this.sim();
    this.tabs.inbox.setText(`Письма (${sim.offers.length})`);
    this.tabs.contracts.setText(`Контракты (${sim.contracts.length})`);
    (Object.keys(this.tabs) as Tab[]).forEach((k) => this.tabs[k].setColor(this.tab === k ? C.accent : C.dim));

    const content: Record<Tab, () => string> = {
      inbox: () => `${this.inboxPage}:${sim.offers.map((o) => o.id).join(',')}`,
      contracts: () => `${this.contractPage}:${sim.slot}:${sim.contracts.map((c) => c.id).join(',')}:${JSON.stringify(sim.links)}`,
      forecast: () => `${sim.slot}:${sim.contracts.length}:${JSON.stringify(sim.links)}:${JSON.stringify(sim.jobs)}:${sim.racks.length}:${sim.pools.length}:${this.forecastPage}`,
      log: () => `${sim.algoLog[0]?.id ?? 0}:${this.logSel}:${this.logPage}`,
      news: () => `${sim.news.length}:${sim.news[0]?.text ?? ''}`,
      help: () => '',
    };
    const sig = `${this.tab}:${content[this.tab]()}`;
    if (sig === this.signature) return;
    this.signature = sig;
    this.body.removeAll(true);
    const build: Record<Tab, () => void> = {
      inbox: () => this.buildInbox(),
      contracts: () => this.buildContracts(),
      forecast: () => this.buildForecast(),
      log: () => this.buildLog(),
      news: () => this.buildNews(),
      help: () => this.buildHelp(),
    };
    build[this.tab]();
  }

  private add(x: number, y: number, s: string, color: string) {
    const t = this.text(x, y, s, 8, color);
    this.body.add(t);
    return t;
  }

  private profileText(o: Offer | Contract): string {
    const p = PROFILES[o.profile];
    return `${p.name}: на единицу CPU ${p.cpu}, RAM ${p.ram}, сеть ${p.net}`;
  }

  private buildInbox() {
    const sim = this.sim();
    const top = Y + 76;
    if (sim.offers.length === 0) {
      this.add(X + 16, top, 'Новых писем нет. Клиенты пишут по утрам.', C.dim);
      return;
    }
    const peak = Math.max(...BALANCE.dayCurve);

    const pages = Math.max(1, Math.ceil(sim.offers.length / 5));
    this.inboxPage = Math.min(this.inboxPage, pages - 1);
    [...sim.offers].sort((a, b) => Number(b.final) - Number(a.final)).slice(this.inboxPage * 5, this.inboxPage * 5 + 5).forEach((o, i) => {
      const y = top + i * 60;
      this.body.add(this.scene.add.rectangle(X + 10, y - 5, W - 20, 58, o.final ? 0x2b2a18 : 0x161c2b).setOrigin(0));
      this.add(X + 20, y, `${o.name}${o.final ? '  ФИНАЛЬНЫЙ КОНТРАКТ' : ''}`, o.final ? C.warn : C.text);
      this.add(X + W - 196, y, `ждёт до конца дня ${o.expiresDay}`, C.dim);
      this.add(X + 20, y + 14, `${this.profileText(o)}. Спрос ${o.size.toFixed(1)}, вечером ${(o.size * peak).toFixed(1)}`, C.dim);
      this.add(X + 20, y + 28, `$${o.price} за единицу, потеря -$${o.penalty}. Продлит при ${pct(o.minShare)} за день`, C.dim);
      this.add(X + 20, y + 42, `Начало: утро дня ${o.startDay ?? sim.day + 1}`, C.accent);
      this.body.add(
        this.button(X + W - 206, y + 36, 'ПРИНЯТЬ', () => {
          this.sim().acceptOffer(o.id);
          this.onAction(`Подключи ${o.name} до дня ${o.startDay ?? sim.day + 1}`, 'info');
          this.render();
        }, '#1f4a32'),
      );
      this.body.add(
        this.button(X + W - 100, y + 36, 'ОТКАЗ', () => {
          this.sim().declineOffer(o.id);
          this.onAction(`Отказ: ${o.name}`, 'info');
          this.render();
        }, '#3a1f2a'),
      );
    });
    if (pages > 1) {
      this.add(X + 16, Y + H - 19, `Письма ${this.inboxPage + 1}/${pages}`, C.dim);
      this.body.add(this.button(X + W - 100, Y + H - 27, 'далее', () => { this.inboxPage = (this.inboxPage + 1) % pages; this.render(); }));
    }
  }

  private buildContracts() {
    const sim = this.sim();
    const top = Y + 78;
    if (sim.contracts.length === 0) {
      this.add(X + 16, top, 'Контрактов нет.\nЗагляни в письма.', C.dim);
      return;
    }
    const cols = [16, 140, 236, 330, 424, 524, 600].map((x) => X + x);
    ['КЛИЕНТ', 'ПРОФИЛЬ', 'СЕЙЧАС', 'ПУЛЫ', 'ДОЛЯ/НОРМА', 'ДОХОД', 'ПОТЕРИ'].forEach((t, i) => this.add(cols[i], top, t, C.faint));
    const pages = Math.max(1, Math.ceil(sim.contracts.length / 10));
    this.contractPage = Math.min(this.contractPage, pages - 1);
    sim.contracts.slice(this.contractPage * 10, this.contractPage * 10 + 10).forEach((c, i) => {
      const y = top + 22 + i * 26;
      const started = c.day <= sim.day;
      const demand = sim.demandNow[c.id] ?? 0;
      const served = sim.served(c.id);
      const share = sim.shareOf(c);
      const pools = sim.pools
        .filter((p) => sim.linkState(c.id, p.id) !== 'none')
        .map((p) => p.name + (sim.linkState(c.id, p.id) === 'active' ? '' : '*'))
        .join('+');
      this.add(cols[0], y, c.name, c.final ? C.warn : C.text);
      this.add(cols[1], y, PROFILES[c.profile].name, C.dim);
      this.add(cols[2], y, started ? `${served.toFixed(1)}/${demand.toFixed(1)}` : `день ${c.day}`, started && demand - served > 0.05 ? C.bad : C.text);
      this.add(cols[3], y, pools || 'НЕТ', pools ? C.accent : C.bad);
      this.add(cols[4], y, `${c.demandSum > 0 ? pct(share) : '—'}/${pct(c.minShare)}`, c.demandSum === 0 ? C.dim : share < c.minShare ? C.bad : share < c.minShare + 0.05 ? C.warn : C.good);
      this.add(cols[5], y, `$${Math.round(c.earned)}`, C.text);
      this.add(cols[6], y, `$${Math.round(c.penalties)}`, c.penalties >= 1 ? C.bad : C.faint);
    });
    this.add(X + 16, Y + H - 50, 'Доля считается за текущий день: обработано / спрос. Ниже нормы утром клиент уйдёт.', C.dim);
    this.add(X + 16, Y + H - 36, '* канал настраивается или отключается. Подключения меняют у балансировщика.', C.dim);
    this.add(X + 16, Y + H - 20, `Продлений: ${sim.renewed}. Потеряно клиентов: ${sim.lost}.`, C.faint);
    if (pages > 1) this.body.add(this.button(X + W - 100, Y + H - 27, `далее ${this.contractPage + 1}/${pages}`, () => { this.contractPage = (this.contractPage + 1) % pages; this.render(); }));
  }

  private buildForecast() {
    const sim = this.sim();
    let y = Y + 78;
    const cols = [16, 190, 290, 390, 490].map((x) => X + x);
    ['ИНТЕРВАЛ', 'СПРОС', 'CPU', 'RAM', 'СЕТЬ'].forEach((t, i) => this.add(cols[i], y, t, C.faint));
    y += 20;
    const cap = sim.pools.reduce((a, p) => { const sp = sim.spec(p); return { cpu: a.cpu + sp.cpu, ram: a.ram + sp.ram, net: a.net + sp.net }; }, { cpu: 0, ram: 0, net: 0 });
    for (let k = 0; k <= BALANCE.slotsPerDay; k++) {
      const slot = sim.slot + k;
      const day = Math.floor(slot / BALANCE.slotsPerDay) + 1;
      if (day > BALANCE.runDays) break;
      const daySlot = slot % BALANCE.slotsPerDay;
      const need = { demand: 0, cpu: 0, ram: 0, net: 0 };
      for (const c of sim.contracts) {
        if (c.day > day) continue;
        const d = k === 0 ? (sim.demandNow[c.id] ?? 0) : sim.forecast(c, daySlot) * (c.day < day ? BALANCE.clientGrowth : 1);
        const p = PROFILES[c.profile];
        need.demand += d;
        need.cpu += d * p.cpu;
        need.ram += d * p.ram;
        need.net += d * p.net;
      }
      const color = daySlot === 2 || daySlot === 3 ? C.warn : C.text;
      this.add(cols[0], y, `День ${day} ${slotLabel(daySlot)}`, color);
      [need.demand, need.cpu, need.ram, need.net].forEach((v, i) => {
        const limit = [Infinity, cap.cpu, cap.ram, cap.net][i];
        this.add(cols[i + 1], y, v.toFixed(1), v > limit + 0.05 ? C.bad : color);
      });
      y += 17;
    }
    y += 10;
    this.add(cols[0], y, 'РЕСУРСЫ ПУЛОВ (CPU в обычном режиме)', C.faint);
    y += 18;
    for (const p of sim.pools) {
      const s = sim.spec(p);
      this.add(cols[0], y, `Пул ${p.name}, ${s.serverPower} кВт`, C.accent);
      this.add(cols[1], y, `до ${s.throughput}`, C.text);
      [s.cpu, s.ram, s.net].forEach((v, i) => this.add(cols[i + 2], y, `${v}`, C.text));
      this.add(X + 560, y, s.cooling > 0 ? `нагрев -${s.cooling}` : 'без холода', s.cooling > 0 ? C.good : C.warn);
      y += 17;
    }
    y += 4;
    const prediction = forecastNextInterval(sim);
    const pages = Math.max(1, Math.ceil(prediction.length / 8));
    this.forecastPage = Math.min(this.forecastPage, pages - 1);
    this.add(cols[0], y, `СЛЕДУЮЩИЙ ИНТЕРВАЛ: ДОЛЯ КЛИЕНТОВ  ${this.forecastPage + 1}/${pages}`, C.accent);
    if (pages > 1) {
      this.body.add(this.button(X + W - 82, y - 6, 'далее', () => { this.forecastPage = (this.forecastPage + 1) % pages; this.render(); }));
    }
    y += 15;
    const visible = prediction.slice(this.forecastPage * 8, this.forecastPage * 8 + 8);
    if (!visible.length) this.add(cols[0], y, 'Нет клиентов в следующем интервале', C.dim);
    visible.forEach((c, i) => {
      const share = c.demand > 0 ? Math.min(1, c.served / c.demand) : 1;
      const label = `${c.name.slice(0, 17)}: ${Math.round(share * 100)}%${c.connected ? '' : ' нет связи'}`;
      this.add(X + 16 + (i % 2) * 320, y + Math.floor(i / 2) * 13, label, !c.connected || share < 0.95 ? C.warn : C.good);
    });
    this.add(cols[0], Y + H - 34, 'Симплекс: с учётом подключений и конкуренции, при продлении договоров.', C.dim);
    this.add(cols[0], Y + H - 20, 'Режим рассчитан для следующего интервала; факт может отличаться.', C.dim);
  }

  // ---------- Журнал алгоритмов ----------

  private buildLog() {
    const sim = this.sim();
    let y = Y + 72;
    const sel = Math.min(this.logSel, sim.algoLog.length - 1);
    const first = Phaser.Math.Clamp(sel - 1, 0, Math.max(0, sim.algoLog.length - 4));
    sim.algoLog.slice(first, first + 4).forEach((e, k) => {
      const i = first + k;
      const label = `Д${e.day} ${slotLabel(e.slot)} ${e.algo === 'bellman' ? '[БЕЛЛМАН]' : '[СИМПЛЕКС]'} ${e.title}`.slice(0, 74);
      const b = this.button(X + 12, y, label, () => this.selectLog(i), i === sel ? '#1f3f7a' : '#161c2b');
      b.setPadding(4, 2, 4, 2);
      this.body.add(b);
      y += 17;
    });
    this.body.add(this.button(X + W - 40, Y + 70, '^', () => this.selectLog(Math.max(0, sel - 1))));
    this.body.add(this.button(X + W - 40, Y + 98, 'v', () => this.selectLog(Math.min(sim.algoLog.length - 1, sel + 1))));
    y += 6;

    const e = sim.algoLog[sel];
    const lines: [string, string][] = [];
    const push = (s: string, c: string) => wrap(s, 80).split('\n').forEach((l, i) => lines.push([i ? `    ${l}` : `  ${l}`, c]));
    const section = (title: string, rows: string[], color: string) => {
      lines.push([title, C.accent]);
      rows.forEach((r) => push(r, color));
    };
    section('ВХОДНЫЕ ДАННЫЕ', e.input, C.text);
    section('ХОД РАСЧЁТА', e.steps, C.dim);
    section('РЕШЕНИЕ', e.solution, C.text);
    lines.push(['ОГРАНИЧЕНИЯ (жёлтые исчерпаны)', C.accent]);
    e.checks.forEach((c) => push(c.text, c.active ? C.warn : C.good));
    section('ФАКТ', e.fact.length ? e.fact : ['интервал ещё идёт'], C.text);

    const per = Math.floor((Y + H - 34 - y) / 14);
    const pages = Math.max(1, Math.ceil(lines.length / per));
    const page = Math.min(this.logPage, pages - 1);
    lines.slice(page * per, page * per + per).forEach(([l, c]) => {
      this.add(X + 12, y, l, c);
      y += 14;
    });
    if (pages > 1) {
      const go = (p: number) => {
        this.logPage = Phaser.Math.Clamp(p, 0, pages - 1);
        this.render();
      };
      this.add(X + W - 250, Y + H - 22, `стр. ${page + 1}/${pages}`, C.dim);
      this.body.add(this.button(X + W - 154, Y + H - 28, 'назад', () => go(page - 1)));
      this.body.add(this.button(X + W - 80, Y + H - 28, 'далее', () => go(page + 1)));
    }
  }

  private selectLog(i: number) {
    this.logSel = i;
    this.logPage = 0;
    this.render();
  }

  private buildNews() {
    let y = Y + 78;
    for (const n of this.sim().news) {
      if (y > Y + H - 50) break;
      const color = n.kind === 'forecast' ? C.warn : n.kind === 'report' ? C.text : C.dim;
      const t = this.add(X + 16, y, wrap(`День ${n.day}: ${n.text}`, 78), color);
      y += t.height + 10;
    }
  }

  private buildHelp() {
    const rows: [string, string][] = [
      ['ТВОЯ РАБОТА', C.accent],
      ['Прими контракт → подключи клиента к пулу → следи за загрузкой.', C.text],
      ['Найди нехватку ресурсов → купи сервер, охлаждение или питание.', C.text],
      ['Поток — условные запросы за интервал; CPU, RAM и сеть — ресурсы.', C.text],
      ['Монтаж: 3 игровые секунды; при ускорении время идёт быстрее.', C.text],
      [`Интервал — 15 секунд, день — 6 интервалов. Пик спроса с 16 до 24 часов.`, C.text],
      ['БЕЛЛМАН: РЕЖИМЫ ПУЛОВ', C.accent],
      ['Смотрит на 3 интервала вперёд. Турбо даёт больше CPU, но греет пул и ест', C.text],
      ['питание. Если скоро пик, контроллер бережёт холод заранее. Поэтому ремонт', C.text],
      ['лучше делать ночью, а кондиционер ставить до вечера.', C.text],
      ['СИМПЛЕКС: РАЗДАЧА ЗАПРОСОВ', C.accent],
      ['Делит CPU, RAM, сеть и поток балансировщика так, чтобы доход был наибольшим.', C.text],
      ['Невыгодный клиент может остаться без ресурсов и уйти: докупи то, что', C.text],
      ['упёрлось в предел, или подключи его ко второму пулу.', C.text],
      ['УПРАВЛЕНИЕ', C.accent],
      ['WASD/стрелки — ходить, E — действие рядом, 1-5 — что купить, Пробел — пауза.', C.text],
      ['Клик по балансировщику — подключения. Окна не останавливают время.', C.text],
      [`ЦЕЛЬ: в день ${BALANCE.runDays} обслужить ГосОблако на ${pct(BALANCE.finalMinShare)} и остаться в плюсе.`, C.warn],
    ];
    let y = Y + 74;
    rows.forEach(([s, color], i) => {
      if (color !== C.text && i > 0) y += 6;
      this.add(X + 16, y, s, color);
      y += 14;
    });
    this.body.add(this.button(X + W / 2 - 50, Y + H - 28, 'ПОНЯТНО', () => this.close(), '#1f4a32'));
  }

  private text(x: number, y: number, s: string, size: number, color: string) {
    return this.scene.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, lineSpacing: 6 });
  }

  private button(x: number, y: number, label: string, onClick: () => void, bg = '#1a2233') {
    const b = this.text(x, y, label, 8, C.text)
      .setPadding(8, 6, 8, 6)
      .setBackgroundColor(bg)
      .setInteractive({ useHandCursor: true });
    b.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.leftButtonDown()) onClick();
    });
    b.on('pointerover', () => b.setAlpha(0.8));
    b.on('pointerout', () => b.setAlpha(1));
    return b;
  }
}
