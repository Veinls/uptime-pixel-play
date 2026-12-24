import Phaser from 'phaser';
import { BALANCE, FONT, GAME_H, GAME_W, MODES, PROFILES } from '../config';
import type { Contract, Pool, Simulation } from '../sim/Simulation';
import { UI as C } from './pixel';

const W = 720;
const H = 410;
const X = (GAME_W - W) / 2;
const Y = (GAME_H - H) / 2 - 10;
const TOP = Y + 66;

const LEFT_X = X + 330;
const POOL_X = X + 500;

const STATE_TEXT = { none: 'не подключён', pending: 'подключается', active: 'подключён', closing: 'отключается' } as const;

export class PortConsole {
  private root: Phaser.GameObjects.Container;
  private body: Phaser.GameObjects.Container;
  private wires: Phaser.GameObjects.Graphics;
  private signature = '';
  private message = '';
  private poolId: number | null = null;
  private page = 0;
  private title: Phaser.GameObjects.Text;
  private timeHint: Phaser.GameObjects.Text;
  isOpen = false;

  constructor(
    private scene: Phaser.Scene,
    private sim: () => Simulation,
    private onAction: (text: string) => void,
    private isPaused: () => boolean,
  ) {
    this.root = scene.add.container(0, 0).setDepth(40).setVisible(false);
    this.body = scene.add.container(0, 0);
    this.wires = scene.add.graphics();
    this.title = this.text(X + 12, Y + 10, '', C.text);
    this.timeHint = this.text(X + W - 300, Y + 10, '', C.warn);
    this.root.add([
      scene.add.rectangle(0, 0, GAME_W, GAME_H, 0x000000, 0.55).setOrigin(0).setInteractive(),
      scene.add.rectangle(X - 6, Y - 6, W + 12, H + 12, 0x2b3442).setOrigin(0),
      scene.add.rectangle(X, Y, W, H, 0x0f1420).setOrigin(0),
      scene.add.rectangle(X, Y, W, 28, 0x1f5a4a).setOrigin(0),
      this.title,
      this.timeHint,
      this.text(X + W - 180, Y + 10, 'E / Esc — закрыть', C.dim),
      this.button(X + W - 32, Y + 5, 'X', () => this.close(), '#3a1f2a'),
      this.wires,
      this.body,
    ]);
  }

  open(poolId: number) {
    this.poolId = poolId;
    this.page = 0;
    this.isOpen = true;
    this.message = '';
    this.signature = '';
    this.root.setVisible(true);
    this.timeHint.setText(this.isPaused() ? 'ПАУЗА · ПРОБЕЛ' : 'ИДЁТ · ПРОБЕЛ');
    this.render();
  }

  close() {
    this.isOpen = false;
    this.root.setVisible(false);
  }

  update() {
    if (this.isOpen) {
      this.timeHint.setText(this.isPaused() ? 'ПАУЗА · ПРОБЕЛ' : 'ИДЁТ · ПРОБЕЛ');
      this.render();
    }
  }

  private render() {
    const s = this.sim();
    const pool = s.pools.find((p) => p.id === this.poolId);
    if (!pool) { this.close(); return; }
    this.title.setText(`ПОДКЛЮЧЕНИЯ КЛИЕНТОВ — ПУЛ ${pool.name}`);
    const sig = JSON.stringify([this.page, pool.id, s.slot, s.links, s.contracts.map((c) => c.id), s.pools.map((p) => p.id), this.message]);
    if (sig === this.signature) return;
    this.signature = sig;
    this.body.removeAll(true);
    this.wires.clear();

    this.add(this.text(X + 12, Y + 42, 'КЛИЕНТ И ПРОФИЛЬ', C.faint));
    this.add(this.text(POOL_X, Y + 42, 'ВЫБРАННЫЙ ПУЛ', C.faint));
    const poolY = TOP;
    this.drawPool(pool, poolY);
    const pages = Math.max(1, Math.ceil(s.contracts.length / 8));
    this.page = Math.min(this.page, pages - 1);
    s.contracts.slice(this.page * 8, this.page * 8 + 8).forEach((c, i) => this.drawClient(c, TOP + i * 34, pool, poolY));
    if (pages > 1) {
      this.add(this.text(X + 285, Y + 42, `${this.page + 1}/${pages}`, C.dim));
      this.add(this.button(X + 330, Y + 34, '<', () => { this.page = (this.page + pages - 1) % pages; this.render(); }));
      this.add(this.button(X + 365, Y + 34, '>', () => { this.page = (this.page + 1) % pages; this.render(); }));
    }
    if (s.contracts.length === 0) this.add(this.text(X + 12, TOP, 'Клиентов нет. Письма ждут на ноутбуке.', C.dim));

    this.add(this.text(X + 12, Y + H - 34, this.message || 'Голубой: поток; серый: нет потока; жёлтый: настройка.', C.warn));
    this.add(this.text(X + 12, Y + H - 18, 'Подключение разрешает серверам этого пула обрабатывать запросы клиента.', C.dim));
  }

  private drawClient(c: Contract, y: number, pool: Pool, poolY: number) {
    const s = this.sim();
    const p = PROFILES[c.profile];
    const started = c.day <= s.day;
    const demand = s.demandNow[c.id] ?? 0;
    const served = s.served(c.id);
    const lost = demand - served > 0.05;
    this.add(this.text(X + 12, y, c.name, C.text));
    const status = started ? `всего ${served.toFixed(1)}/${demand.toFixed(1)}` : `с дня ${c.day}`;
    this.add(this.text(X + 12, y + 13, `${p.name} ${status}`, lost ? C.bad : C.dim));

    {
      const state = s.linkState(c.id, pool.id);
      const on = state === 'active' || state === 'pending';
      const actions = { none: 'подключить', pending: 'отменить', active: 'отключить', closing: 'отключается' } as const;
      this.add(this.text(X + 178, y, STATE_TEXT[state], state === 'active' ? C.good : state === 'none' ? C.dim : C.warn));
      const b = this.button(X + 178, y + 11, actions[state], () => this.toggle(c, pool), on ? '#1f4a32' : '#1a2233');
      this.add(b);
      if (state === 'none') return;

      const flow = s.flow(c.id, pool.id);
      const color = state === 'active' ? (flow > 0.05 ? 0x7cf0ff : 0x4b5263) : 0xffd23f;
      const from = { x: LEFT_X, y: y + 10 };
      const to = { x: POOL_X - 6, y: poolY + 20 + (s.contracts.indexOf(c) % 8) * 9 };
      this.wires.lineStyle(flow > 0.05 ? 2 + Math.min(4, flow / 3) : 1, color, 0.8).lineBetween(from.x, from.y, to.x, to.y);
      if (flow > 0.05) {
        const k = 0.5;
        this.add(this.text(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k - 4, flow.toFixed(1), C.text).setBackgroundColor('#0f1420'));
      }
    }
  }

  private drawPool(pool: Pool, y: number) {
    const s = this.sim();
    this.add(this.scene.add.rectangle(POOL_X - 6, y - 6, 214, 118, 0x161c2b).setOrigin(0));
    const used = s.portsUsed(pool.id);
    this.add(this.text(POOL_X, y, `ПУЛ ${pool.name}: ${MODES[pool.mode].name}`, C.accent));
    this.add(this.text(POOL_X, y + 16, `занято портов ${used}/${BALANCE.lbPorts}`, used >= BALANCE.lbPorts ? C.warn : C.text));
    const load = s.poolLoad(pool);
    const rows: [string, { used: number; limit: number }][] = [
      ['CPU', load.cpu],
      ['RAM', load.ram],
      ['сеть', load.net],
      ['поток', load.throughput],
    ];
    rows.forEach(([name, l], i) => {
      const full = l.limit > 0 && l.limit - l.used < 1e-6;
      this.add(this.text(POOL_X, y + 36 + i * 15, `${name.padEnd(6)}${l.used.toFixed(1)}/${l.limit.toFixed(1)}`, full ? C.bad : C.dim));
    });
  }

  private toggle(c: Contract, pool: Pool) {
    const s = this.sim();
    const state = s.linkState(c.id, pool.id);
    if (state === 'closing') {
      this.message = 'Канал дорабатывает интервал, порт скоро освободится';
    } else {
      const err = state === 'none' ? s.connect(c.id, pool.id) : s.disconnect(c.id, pool.id);
      this.message = err ?? (state === 'none' ? `${c.name}: настройка займёт полный интервал` : state === 'pending' ? `${c.name}: настройка отменена` : `${c.name}: отключаем от пула ${pool.name}`);
      if (!err) this.onAction(this.message);
    }
    this.render();
  }

  private add(o: Phaser.GameObjects.GameObject) {
    this.body.add(o);
  }

  private text(x: number, y: number, s: string, color: string) {
    return this.scene.add.text(x, y, s, { fontFamily: FONT, fontSize: '8px', color, lineSpacing: 6 });
  }

  private button(x: number, y: number, label: string, onClick: () => void, bg = '#1a2233') {
    const b = this.text(x, y, label, C.text).setPadding(6, 5, 6, 5).setBackgroundColor(bg).setInteractive({ useHandCursor: true });
    b.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.leftButtonDown()) onClick();
    });
    return b;
  }
}
