import Phaser from 'phaser';
import { BALANCE, FONT, GAME_H, GAME_W, MODES, PX, SERVER_TYPES, SLOT_SEC, type ServerTypeId } from '../config';
import { Player } from '../objects/Player';
import { loadGame, saveGame } from '../game/save';
import type { GameStartData } from '../game/types';
import { ORDER_ERROR_TEXT, Simulation, type OrderError, type Pool, type Pos, type Server, type SimEventKind, type SimState } from '../sim/Simulation';
import { Laptop } from '../ui/Laptop';
import { explainPoolMode } from '../sim/planner';
import { PortConsole } from '../ui/PortConsole';
import { COOLER_H, COOLER_W, DESK_H, DESK_W, RACK_H, RACK_W, SERVER_H, SERVER_W, SLOT_STEP, SLOT_Y0 } from './BootScene';

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ServerView {
  server: Server;
  rack: number;
  led: Phaser.GameObjects.Image;

  bar: Phaser.GameObjects.Rectangle;
  phase: number;

  x: number;
  y: number;
}

interface CoolerView {
  img: Phaser.GameObjects.Image;
  led: Phaser.GameObjects.Image;
  x: number;
  y: number;
}

type Kind = 'rack' | 'cooler' | 'desk';
type PlaceKind = 'rack' | 'cooler';
type ShopId = ServerTypeId | PlaceKind;

interface SaveData {
  sim: SimState;
  player: Pos;
}

interface Near {
  kind: Kind;
  index: number;
}

// ---------- Раскладка экрана ----------
const HUD_H = 48;
const PANEL_Y = 464;
const ROOM = { x: 200, y: 56, w: GAME_W - 200, h: 400 };
const CLOUD = { x: 96, y: 230 };
const CLOUD_OUT: Point = { x: 134, y: 232 };

const TRAY_X = 196;
const SIDE = { x: 12, y: 290, w: 156 };

const POOLS = { x: 12, y: 58, w: 156, step: 74 };

const START_RACK: Pos = { x: 285, y: 270 };
const START_COOLER: Pos = { x: 375, y: 270 };
const DESK: Pos = { x: 300, y: 446 };
const PLAYER_START: Pos = { x: 460, y: 350 };

const SMALL_ROOM_W = 384;
const WALL_X = ROOM.x + SMALL_ROOM_W;

const SIZE: Record<Kind, { w: number; h: number; foot: number }> = {
  rack: { w: RACK_W * PX, h: RACK_H * PX, foot: 24 },
  cooler: { w: COOLER_W * PX, h: COOLER_H * PX, foot: 20 },
  desk: { w: DESK_W * PX, h: DESK_H * PX, foot: 26 },
};

const objRect = (kind: Kind, p: Pos): Rect => ({
  x: p.x - SIZE[kind].w / 2,
  y: p.y - SIZE[kind].h,
  w: SIZE[kind].w,
  h: SIZE[kind].h,
});
const footRect = (kind: Kind, p: Pos): Rect => ({
  x: p.x - SIZE[kind].w / 2,
  y: p.y - SIZE[kind].foot,
  w: SIZE[kind].w,
  h: SIZE[kind].foot,
});
const overlap = (a: Rect, b: Rect, pad = 0) =>
  a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

const depthOf = (bottom: number) => 2 + bottom / 1000;

const COLORS = {
  text: '#e6edf3',
  dim: '#7d8799',
  faint: '#4b5263',
  good: '#3ef07a',
  warn: '#ffd23f',
  bad: '#ff4d4d',
  accent: '#7cf0ff',
  cold: '#9fd8ff',
};

const MODE_COLOR = [COLORS.faint, COLORS.good, COLORS.accent, COLORS.warn];
const SPEEDS = [0, 1, 2, 4];
const SHOP: ShopId[] = ['basic', 'pro', 'lb', 'rack', 'cooler'];

export class GameScene extends Phaser.Scene {
  private sim!: Simulation;
  private player!: Player;
  private laptop!: Laptop;
  private ports!: PortConsole;
  private selected: ServerTypeId = 'basic';
  private speed = 1;
  private placing: PlaceKind | null = null;
  private near: Near | null = null;

  private roomObjs: Phaser.GameObjects.GameObject[] = [];
  private serverViews: ServerView[] = [];
  private coolerViews: CoolerView[] = [];
  private rackLabels: Phaser.GameObjects.Text[] = [];

  private rackTemps: Phaser.GameObjects.Text[] = [];
  private rackHalos: Phaser.GameObjects.Rectangle[] = [];

  private rangeGfx!: Phaser.GameObjects.Graphics;

  private jobGfx!: Phaser.GameObjects.Graphics;
  private hoverCooler = -1;
  private cables!: Phaser.GameObjects.Graphics;
  private paths: Point[][] = [];
  private night!: Phaser.GameObjects.Rectangle;
  private hover!: Phaser.GameObjects.Image;
  private hovered: { ri: number; si: number } | null = null;
  private tooltip!: Phaser.GameObjects.Text;
  private prompt!: Phaser.GameObjects.Text;
  private nearFrame!: Phaser.GameObjects.Rectangle;
  private laptopImg!: Phaser.GameObjects.Image;
  private envelope!: Phaser.GameObjects.Image;
  private envelopeText!: Phaser.GameObjects.Text;
  private packetBudget = 0;
  private animT = 0;

  private floats: { t: Phaser.GameObjects.Text; left: number }[] = [];

  private placeGhost!: Phaser.GameObjects.Image;
  private placeFrame!: Phaser.GameObjects.Rectangle;

  private moneyText!: Phaser.GameObjects.Text;
  private rentText!: Phaser.GameObjects.Text;
  private flowText!: Phaser.GameObjects.Text;
  private hudBars!: Phaser.GameObjects.Graphics;
  private loadText!: Phaser.GameObjects.Text;
  private shareText!: Phaser.GameObjects.Text;
  private slotText!: Phaser.GameObjects.Text;
  private slotLeft!: Phaser.GameObjects.Text;
  private clockText!: Phaser.GameObjects.Text;
  private clientsText!: Phaser.GameObjects.Text;
  private poolTexts: Phaser.GameObjects.Text[] = [];
  private powerText!: Phaser.GameObjects.Text;
  private supplyButton!: Phaser.GameObjects.Text;
  private jobsTitle!: Phaser.GameObjects.Text;
  private jobsText!: Phaser.GameObjects.Text;
  private shopCards: { id: ShopId; frame: Phaser.GameObjects.Rectangle }[] = [];
  private speedButtons: { speed: number; text: Phaser.GameObjects.Text }[] = [];
  private logLines: { text: string; kind: SimEventKind }[] = [];
  private logText: Phaser.GameObjects.Text[] = [];
  private gameOverShown = false;
  private startMode: GameStartData['mode'] = 'new';
  private goalText!: Phaser.GameObjects.Text;
  private adviceText!: Phaser.GameObjects.Text;
  private peakText!: Phaser.GameObjects.Text;
  private pauseMenu: Phaser.GameObjects.Container | null = null;
  private pauseIndex = 0;
  private speedBeforePause = 1;

  private intro = false;

  constructor() {
    super('game');
  }

  init(data: GameStartData) {
    this.startMode = data?.mode ?? 'new';
  }

  create() {

    let playerStart: Pos = PLAYER_START;
    let loaded: Simulation | null = null;
    if (this.startMode === 'continue') {
      const save = loadGame<SaveData>();
      if (save?.sim) loaded = Simulation.fromState(save.sim);
      if (loaded && save?.player) playerStart = save.player;
    }
    this.sim = loaded ?? new Simulation({ rack: START_RACK, cooler: START_COOLER });
    this.pauseMenu = null;
    this.selected = 'basic';
    this.speed = 1;
    this.placing = null;
    this.near = null;
    this.roomObjs = [];
    this.serverViews = [];
    this.coolerViews = [];
    this.rackLabels = [];
    this.shopCards = [];
    this.speedButtons = [];
    this.logLines = [];
    this.logText = [];
    this.hovered = null;
    this.gameOverShown = false;
    this.packetBudget = 0;
    this.animT = 0;
    this.floats = [];
    this.poolTexts = [];
    this.tweens.timeScale = 1;

    this.input.mouse?.disableContextMenu();

    this.drawRoom();
    this.cables = this.add.graphics().setDepth(1);
    this.rangeGfx = this.add.graphics().setDepth(1.6);
    this.jobGfx = this.add.graphics().setDepth(8);
    this.hoverCooler = -1;
    this.night = this.add.rectangle(ROOM.x, ROOM.y, ROOM.w, ROOM.h, 0x0a1030, 0).setOrigin(0).setDepth(4);
    this.hover = this.add.image(0, 0, 'slot-hover').setOrigin(0).setScale(PX).setDepth(7).setVisible(false);
    this.nearFrame = this.add.rectangle(0, 0, 10, 10).setOrigin(0).setStrokeStyle(2, 0x7cf0ff, 0.8).setDepth(7).setVisible(false);

    this.placeGhost = this.add.image(0, 0, 'rack').setOrigin(0.5, 1).setScale(PX).setAlpha(0.5).setDepth(7).setVisible(false);
    this.placeFrame = this.add.rectangle(0, 0, 10, 10).setOrigin(0).setDepth(7).setVisible(false);

    this.drawDesk();
    this.drawWall();
    this.player = new Player(this, playerStart.x, playerStart.y, (x, y) => this.canStand(x, y));

    this.drawHud();
    this.drawSide();
    this.drawPanel();

    this.tooltip = this.text(0, 0, '', 8, COLORS.text).setWordWrapWidth(420)
      .setDepth(20)
      .setBackgroundColor('#0b0d12')
      .setPadding(6, 6, 6, 6)
      .setVisible(false);
    this.prompt = this.text(0, 0, '', 8, COLORS.text)
      .setDepth(19)
      .setBackgroundColor('#0b0d12')
      .setPadding(6, 6, 6, 6)
      .setOrigin(0.5, 1)
      .setVisible(false);

    this.laptop = new Laptop(this, () => this.sim, (text, kind) => this.log(text, kind === 'good' ? 'contract-ok' : 'info'), () => this.speed === 0);
    this.ports = new PortConsole(this, () => this.sim, (text) => this.log(text, 'info'), () => this.speed === 0);

    const kb = this.input.keyboard!;
    const keys = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'];
    SHOP.forEach((id, i) => kb.on(`keydown-${keys[i]}`, () => !this.pauseMenu && this.select(id)));
    kb.on('keydown-E', () => !this.pauseMenu && this.interact());
    kb.on('keydown-ESC', () => {
      if (this.ports.isOpen) this.ports.close();
      else if (this.laptop.isOpen) this.laptop.close();
      else if (this.placing) this.setPlacing(null);
      else this.togglePause();
    });
    kb.on('keydown-SPACE', () => !this.pauseMenu && this.setSpeed(this.speed === 0 ? 1 : 0));
    kb.on('keydown-UP', () => this.movePause(-1));
    kb.on('keydown-DOWN', () => this.movePause(1));
    kb.on('keydown-ENTER', () => this.confirmPause());

    this.events.once('shutdown', () => {
      this.input.keyboard?.removeAllKeys(true);
      this.input.keyboard?.clearCaptures();
    });

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.updatePlacement(p));
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onScenePointerDown(p));

    this.rebuildRoom();
    if (loaded) {
      this.log(`С возвращением! День ${this.sim.day}`, 'info');
    } else {
      this.log('Подойди к столу: там почта', 'mail');
      this.log('WASD/стрелки, E — действие', 'info');

      this.intro = true;
      this.setSpeed(0);
      this.laptop.open('help');
    }
  }

  update(_time: number, deltaMs: number) {
    const realDt = Math.min(deltaMs, 100) / 1000;
    const dt = realDt * this.speed;
    this.animT += dt;
    this.sim.step(dt);
    if (!this.sim.gameOver) this.player.update(realDt, this.uiOpen || this.placing !== null || this.pauseMenu !== null);
    this.laptop.update();
    this.ports.update();
    if (this.intro && !this.laptop.isOpen) {
      this.intro = false;
      if (this.speed === 0 && !this.pauseMenu) this.setSpeed(1);
    }

    let rebuild = false;
    for (const e of this.sim.drainEvents()) {
      if (e.text) this.log(e.text, e.kind);
      if (e.text.startsWith('Готово:')) this.log('Новый расчёт — в конце интервала', 'info');
      if (e.kind === 'interval') rebuild = true;
      if (e.kind === 'new-day') this.save();
    }
    if (rebuild) this.rebuildRoom();

    this.updateNear();
    this.updateFloats(realDt);
    this.spawnPackets(dt);
    this.updateServers(dt);
    this.updateCoolers(dt);
    this.updateJob(dt);
    this.updateDesk();
    this.updateHud();
    if (this.hovered && !this.placing) this.showTooltip(this.slotTooltip(this.hovered.ri, this.hovered.si));

    if (this.sim.gameOver && !this.gameOverShown) this.showGameOver();
  }

  // ---------- Сохранение, пауза, конец ----------

  private save() {
    if (this.sim.gameOver) return;
    const data: SaveData = { sim: this.sim.toState(), player: { x: this.player.x, y: this.player.y } };
    saveGame(data);
  }

  private togglePause() {
    if (this.sim.gameOver) return;
    if (this.pauseMenu) {
      this.closePause();
      return;
    }
    this.speedBeforePause = this.speed || 1;
    this.setSpeed(0);
    this.hideTooltip();
    const items = ['Продолжить', 'Сохранить и выйти в меню', 'Закончить игру досрочно'];
    const c = this.add.container(0, 0).setDepth(45);
    c.add(this.add.rectangle(0, 0, GAME_W, GAME_H, 0x000000, 0.6).setOrigin(0).setInteractive());
    c.add(this.add.rectangle(GAME_W / 2 - 170, 150, 340, 220, 0x141821).setOrigin(0).setStrokeStyle(2, 0x7cf0ff));
    c.add(this.text(GAME_W / 2, 176, 'ПАУЗА', 16, COLORS.accent).setOrigin(0.5, 0));
    items.forEach((label, i) => {
      const t = this.text(GAME_W / 2, 230 + i * 40, label, 8, COLORS.text)
        .setOrigin(0.5, 0)
        .setPadding(10, 8, 10, 8)
        .setInteractive({ useHandCursor: true });
      t.on('pointerover', () => {
        this.pauseIndex = i;
        this.drawPauseSelection();
      });
      t.on('pointerdown', () => {
        this.pauseIndex = i;
        this.confirmPause();
      });
      t.setData('pauseItem', i);
      c.add(t);
    });
    c.add(this.text(GAME_W / 2, 346, 'Игра сохраняется каждое утро', 8, COLORS.faint).setOrigin(0.5, 0));
    this.pauseMenu = c;
    this.pauseIndex = 0;
    this.drawPauseSelection();
  }

  private drawPauseSelection() {
    if (!this.pauseMenu) return;
    for (const o of this.pauseMenu.list) {
      const t = o as Phaser.GameObjects.Text;
      const i = t.getData?.('pauseItem');
      if (i === undefined) continue;
      const sel = i === this.pauseIndex;
      t.setBackgroundColor(sel ? '#1f3f7a' : '#141821').setColor(sel ? COLORS.text : COLORS.dim);
    }
  }

  private movePause(d: number) {
    if (!this.pauseMenu) return;
    this.pauseIndex = (this.pauseIndex + d + 3) % 3;
    this.drawPauseSelection();
  }

  private closePause() {
    this.pauseMenu?.destroy();
    this.pauseMenu = null;
    this.setSpeed(this.speedBeforePause);
  }

  private confirmPause() {
    if (!this.pauseMenu) return;
    const i = this.pauseIndex;
    if (i === 0) {
      this.closePause();
    } else if (i === 1) {
      this.save();
      this.tweens.resumeAll();
      this.scene.start('menu');
    } else {
      this.closePause();
      this.sim.surrender();
    }
  }

  // ---------- Комната ----------

  private drawRoom() {
    for (let x = ROOM.x; x < ROOM.x + ROOM.w; x += 16 * PX) {
      for (let y = ROOM.y; y < ROOM.y + ROOM.h; y += 16 * PX) {
        this.add.image(x, y, 'floor').setOrigin(0).setScale(PX).setDepth(0);
      }
    }
    const g = this.add.graphics().setDepth(0);
    g.fillStyle(0x0b0d12).fillRect(ROOM.x - 6, ROOM.y, 6, ROOM.h);
    g.fillStyle(0x0b0d12).fillRect(ROOM.x, ROOM.y + ROOM.h, ROOM.w, 6);

    this.add.image(CLOUD.x, CLOUD.y, 'cloud').setScale(PX).setDepth(3);
    this.drawWall();
    this.text(CLOUD.x, CLOUD.y + 22, 'ИНТЕРНЕТ', 8, COLORS.dim).setOrigin(0.5, 0).setDepth(3);
  }

  private drawWall() {
    for (let x = WALL_X + 12; x < ROOM.x + ROOM.w; x += 16 * PX) {
      for (let y = ROOM.y; y < ROOM.y + ROOM.h; y += 16 * PX) this.add.image(x, y, 'locked').setOrigin(0).setScale(PX).setDepth(0.5);
    }
    for (let y = ROOM.y; y < ROOM.y + ROOM.h; y += 16 * PX) this.add.image(WALL_X, y, 'wall').setOrigin(0).setScale(PX).setDepth(0.6);
    const cx = (WALL_X + 12 + ROOM.x + ROOM.w) / 2;
    this.text(cx, ROOM.y + ROOM.h / 2, 'ЗАКРЫТО', 8, COLORS.faint).setOrigin(0.5).setDepth(0.7);
  }

  private drawDesk() {
    const d = depthOf(DESK.y);
    this.add.image(DESK.x, DESK.y, 'desk').setOrigin(0.5, 1).setScale(PX).setDepth(d);

    this.laptopImg = this.add
      .image(DESK.x - 18, DESK.y - SIZE.desk.h + 8 * PX + 2, 'laptop')
      .setOrigin(0.5, 1)
      .setScale(PX)
      .setDepth(d + 0.0001);
    this.envelope = this.add.image(DESK.x - 18, 0, 'envelope').setOrigin(0.5, 1).setScale(PX).setDepth(9).setVisible(false);
    this.envelopeText = this.text(DESK.x - 2, 0, '', 8, COLORS.warn).setOrigin(0, 1).setDepth(9).setVisible(false);
  }

  private updateDesk() {
    const n = this.sim.offers.length;
    const blink = Math.floor(this.time.now / 400) % 2 === 0;
    this.laptopImg.setTexture(n > 0 && blink ? 'laptop-mail' : 'laptop');
    const by = DESK.y - SIZE.desk.h - 8 + Math.sin(this.time.now / 250) * 3;
    this.envelope.setVisible(n > 0).setY(by);
    this.envelopeText.setVisible(n > 0).setY(by - 2).setText(`${n}`);
  }

  private footprints(): Rect[] {
    return [
      ...this.sim.racks.map((r) => footRect('rack', r.pos)),
      ...this.sim.coolers.map((c) => footRect('cooler', c.pos)),
      footRect('desk', DESK),
    ];
  }

  private canStand(x: number, y: number): boolean {
    if (x < ROOM.x + 12 || x > WALL_X - 12 || y < ROOM.y + 30 || y > ROOM.y + ROOM.h - 2) return false;
    const feet: Rect = { x: x - 9, y: y - 6, w: 18, h: 6 };
    return !this.footprints().some((r) => overlap(feet, r));
  }

  private rackPath(ri: number): Point[] {
    const p = this.sim.racks[ri].pos;
    const top = p.y - SIZE.rack.h;
    const tray = top - 36;
    return [CLOUD_OUT, { x: TRAY_X, y: CLOUD_OUT.y }, { x: TRAY_X, y: tray }, { x: p.x, y: tray }, { x: p.x, y: top }];
  }

  private track<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.roomObjs.push(o);
    return o;
  }

  private rebuildRoom() {
    this.tweens.killTweensOf(this.roomObjs);
    this.roomObjs.forEach((o) => o.destroy());
    this.roomObjs = [];
    this.serverViews = [];
    this.coolerViews = [];
    this.rackLabels = [];
    this.rackTemps = [];
    this.rackHalos = [];
    this.paths = [];
    this.cables.clear();
    this.cables.lineStyle(PX, 0x1f6f8b);

    const sim = this.sim;

    sim.racks.forEach((rack, ri) => {
      const pos = rack.pos;
      const r = objRect('rack', pos);
      const d = depthOf(pos.y);

      const path = this.rackPath(ri);
      this.paths.push(path);
      if (rack.online) {
        this.cables.beginPath();
        this.cables.moveTo(path[0].x, path[0].y);
        for (const p of path.slice(1)) this.cables.lineTo(p.x, p.y);
        this.cables.strokePath();
      }

      const rackImage = this.track(this.add.image(r.x, r.y, 'rack').setOrigin(0).setScale(PX).setDepth(d).setAlpha(rack.online ? 1 : 0.45).setInteractive({ useHandCursor: true }));
      rackImage.on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.rightButtonDown() || this.placing || this.uiOpen || this.sim.gameOver || this.pauseMenu) return;
        if (!this.isNear('rack', ri)) { this.floatText(p.worldX, p.worldY, 'Подойди к стойке', COLORS.dim); return; }
        this.report(this.sim.orderRemoveRack(rack.id), p.worldX, p.worldY, 'Демонтаж стойки', COLORS.warn);
      });
      const pool = sim.rackPool(ri);
      if (pool) this.track(this.add.rectangle(r.x - 3, r.y, 3, r.h, pool.name === 'A' ? 0x7cf0ff : 0xffb366).setOrigin(0).setDepth(d + 0.001));

      rack.slots.forEach((server, si) => {
        const x = r.x + 2 * PX;
        const y = r.y + (SLOT_Y0 + si * SLOT_STEP) * PX;
        if (server) this.drawServer(server, ri, x, y, d);

        const zone = this.track(
          this.add.zone(x, y, SERVER_W * PX, SERVER_H * PX).setOrigin(0).setDepth(d + 0.002).setInteractive({ useHandCursor: true }),
        );
        zone.on('pointerover', () => {
          if (this.placing || this.uiOpen) return;
          this.hovered = { ri, si };
          this.hover.setPosition(x, y).setVisible(true);
          this.showTooltip(this.slotTooltip(ri, si));
        });
        zone.on('pointerout', () => {
          this.hovered = null;
          this.hover.setVisible(false);
          this.hideTooltip();
        });
        zone.on('pointerdown', (p: Phaser.Input.Pointer) => this.onSlotClick(p, ri, si));
      });

      this.rackLabels.push(this.track(this.text(pos.x, r.y - 30, '', 8, COLORS.dim).setOrigin(0.5, 0).setAlign('center').setBackgroundColor('#0b0d12').setPadding(4, 2, 4, 2).setDepth(6.5)));

      this.rackTemps.push(
        this.track(
          this.text(pos.x, r.y + (SLOT_Y0 + 6 * SLOT_STEP) * PX + 1, '', 8, COLORS.dim)
            .setOrigin(0.5, 0)
            .setDepth(d + 0.0004),
        ),
      );
      this.rackHalos.push(this.track(this.add.rectangle(pos.x, pos.y - 20, r.w + 40, 70, 0xff3020, 0).setDepth(1.5)));
    });

    sim.coolers.forEach((c, ci) => this.drawCooler(c.id, c.pos, c.online, ci));

    if (this.hovered && !sim.racks[this.hovered.ri]) {
      this.hovered = null;
      this.hover.setVisible(false);
      this.hideTooltip();
    }
    if (this.hovered) {
      const p = this.input.activePointer;
      const r = objRect('rack', sim.racks[this.hovered.ri].pos);
      const x = r.x + 2 * PX;
      const y = r.y + (SLOT_Y0 + this.hovered.si * SLOT_STEP) * PX;
      const inside = p.worldX >= x && p.worldX < x + SERVER_W * PX && p.worldY >= y && p.worldY < y + SERVER_H * PX;
      if (!inside) {
        this.hovered = null;
        this.hover.setVisible(false);
        this.hideTooltip();
      }
    }
  }

  private drawServer(server: Server, ri: number, x: number, y: number, d: number) {
    const img = this.track(this.add.image(x, y, `server-${server.type}`).setOrigin(0).setScale(PX).setDepth(d + 0.0001));
    if (server.online) {
      const led = this.track(this.add.image(x + 2 * PX, y + 2 * PX, 'led-green').setOrigin(0).setScale(PX).setDepth(d + 0.0003));

      const bar = this.track(this.add.rectangle(x, y + SERVER_H * PX, 0, PX - 1, 0x3ef07a).setOrigin(0).setDepth(d + 0.0003));
      this.serverViews.push({ server, rack: ri, led, bar, phase: Math.random(), x: x + SERVER_W * PX, y });
      if (!this.sim.isWorking(server)) img.setAlpha(0.6);
    } else {
      img.setAlpha(0.35);
    }
    const markKey = !server.online ? 'slot-pending' : server.broken || this.sim.jobFor(server.id) ? 'slot-remove' : null;
    if (markKey) {
      const mark = this.track(this.add.image(x, y, markKey).setOrigin(0).setScale(PX).setDepth(d + 0.0002));
      this.tweens.add({ targets: mark, alpha: 0.2, duration: 400, yoyo: true, repeat: -1 });
    }
  }

  private drawCooler(id: number, pos: Pos, online: boolean, ci: number) {
    const r = objRect('cooler', pos);
    const d = depthOf(pos.y);
    const img = this.track(
      this.add.image(r.x, r.y, 'cooler-0').setOrigin(0).setScale(PX).setDepth(d).setAlpha(online ? 1 : 0.4).setInteractive({ useHandCursor: true }),
    );
    const led = this.track(this.add.image(r.x + 16 * PX, r.y + 21 * PX, 'led-green').setOrigin(0).setScale(PX).setDepth(d + 0.0001));
    this.coolerViews.push({ img, led, x: pos.x, y: r.y + 14 * PX });
    img.on('pointerover', () => {
      if (this.placing || this.uiOpen) return;
      this.hoverCooler = ci;
      this.showTooltip(this.coolerTooltip(ci));
    });
    img.on('pointerout', () => {
      this.hoverCooler = -1;
      this.hideTooltip();
    });
    img.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.placing || this.uiOpen || !p.rightButtonDown()) return;
      if (!this.isNear('cooler', ci)) {
        this.floatText(p.worldX, p.worldY, 'Подойди ближе', COLORS.dim);
        return;
      }
      this.report(this.sim.orderRemoveCooler(id), p.worldX, p.worldY, 'Демонтаж в очереди', COLORS.warn);
    });
  }

  private updateRackLabels() {
    this.rackLabels.forEach((label, ri) => {
      const rack = this.sim.racks[ri];
      const pool = this.sim.rackPool(ri);
      if (!rack.online) label.setText('\nсборка').setColor(COLORS.warn);
      else if (!pool) label.setText('без пула\nнужен балансир').setColor(COLORS.bad);
      else label.setText(`ПУЛ ${pool.name}\n${MODES[pool.mode].name}`).setColor(pool.name === 'A' ? '#7cf0ff' : '#ffb366');
    });
  }

  // ---------- Взаимодействие ----------

  private posOf(kind: Kind, index: number): Pos {
    return kind === 'rack' ? this.sim.racks[index].pos : kind === 'cooler' ? this.sim.coolers[index].pos : DESK;
  }

  private updateNear() {
    let best: Near | null = null;
    let bestD: number = BALANCE.reach;
    const check = (kind: Kind, index: number) => {

      const f = footRect(kind, this.posOf(kind, index));
      const dx = Math.max(f.x - this.player.x, 0, this.player.x - (f.x + f.w));
      const dy = Math.max(f.y - this.player.y, 0, this.player.y - 6 - (f.y + f.h));
      const d = Math.hypot(dx, dy);
      if (d <= bestD) {
        bestD = d;
        best = { kind, index };
      }
    };
    this.sim.racks.forEach((_, i) => check('rack', i));
    this.sim.coolers.forEach((_, i) => check('cooler', i));
    check('desk', 0);
    this.near = best;

    if (!best || this.uiOpen || this.placing || this.sim.gameOver) {
      this.nearFrame.setVisible(false);
      this.prompt.setVisible(false);
      return;
    }
    const near: Near = best;
    const pos = this.posOf(near.kind, near.index);
    const r = objRect(near.kind, pos);
    this.nearFrame.setPosition(r.x - 4, r.y - 4).setSize(r.w + 8, r.h + 8).setVisible(true);

    if (this.hovered) {
      this.prompt.setVisible(false);
      return;
    }
    const text = this.promptText(near);
    if (this.prompt.text !== text) this.prompt.setText(text);
    const pw = this.prompt.width;
    const ph = this.prompt.height;
    let px = pos.x;
    let py = r.y - 6;
    if (near.kind !== 'desk') {

      px = r.x + r.w + 10 + pw / 2;
      py = r.y + ph + 8;
    }
    px = Phaser.Math.Clamp(px, ROOM.x + pw / 2, GAME_W - pw / 2 - 4);
    this.prompt.setPosition(px, Math.max(HUD_H + ph + 44, py)).setVisible(true);
  }

  private promptText(n: Near): string {
    const sim = this.sim;
    if (n.kind === 'desk') {
      const k = sim.offers.length;
      return `НОУТБУК: ${k > 0 ? `новых писем ${k}` : 'писем нет'}\nE — открыть`;
    }
    if (n.kind === 'cooler') {
      const c = sim.coolers[n.index];
      if (!c.online) return 'КОНДИЦИОНЕР: ждёт монтажа';
      return `КОНДИЦИОНЕР: пул ${sim.poolAt(c.pos)?.name ?? '—'}\nПКМ — снять, +$${BALANCE.coolerCost * BALANCE.sellRefund}`;
    }
    const target = this.rackAction(n.index);
    const t = SERVER_TYPES[this.selected];
    const action =
      target.kind === 'repair'
        ? `E — починить за $${sim.repairCost(target.server)}`
        : target.kind === 'install'
          ? `E — поставить ${t.name} $${t.cost}`
          : 'Стойка заполнена';
    return `СТОЙКА ${n.index + 1}\n${action}\nЛКМ по балансиру — подключения\nЛКМ по серверу — обслужить\nПКМ по стойке — продать пустую`;
  }

  private rackAction(ri: number): { kind: 'repair'; server: Server } | { kind: 'install'; slot: number } | { kind: 'full' } {
    const { slots } = this.sim.racks[ri];
    const broken = slots.find((s) => s?.broken && !this.sim.jobFor(s.id));
    if (broken) return { kind: 'repair', server: broken };
    const slot = slots.indexOf(null);
    return slot >= 0 ? { kind: 'install', slot } : { kind: 'full' };
  }

  private isNear(kind: Kind, index: number) {
    return this.near?.kind === kind && this.near.index === index;
  }

  private get uiOpen(): boolean {
    return this.laptop.isOpen || this.ports.isOpen;
  }

  private interact() {
    if (this.ports.isOpen) {
      this.ports.close();
      return;
    }
    if (this.laptop.isOpen) {
      this.laptop.close();
      return;
    }
    if (!this.near || this.placing || this.sim.gameOver) return;
    const n = this.near;
    if (n.kind === 'desk') {
      this.hideTooltip();
      this.laptop.open();
      return;
    }
    if (n.kind !== 'rack') return;
    const { x, y } = this.player;
    const a = this.rackAction(n.index);
    if (a.kind === 'repair') this.orderRepair(a.server, x, y - 50);
    else if (a.kind === 'install') this.orderInstall(n.index, a.slot, x, y - 50);
  }

  private report(err: OrderError | null, x: number, y: number, okText: string, okColor: string): boolean {
    this.floatText(x, y, err ? ORDER_ERROR_TEXT[err] : okText, err ? COLORS.bad : okColor);
    if (err) return false;
    this.rebuildRoom();
    return true;
  }

  private orderInstall(ri: number, si: number, x: number, y: number) {
    const t = SERVER_TYPES[this.selected];
    if (this.report(this.sim.orderServer(this.selected, ri, si), x, y, `-$${t.cost}`, COLORS.warn)) this.log(`Монтаж ${t.name}: расчёт обновится в конце интервала`, 'info');
  }

  private orderRepair(s: Server, x: number, y: number) {
    const cost = this.sim.repairCost(s);
    const what = s.broken ? 'ремонт' : 'обслуживание';
    if (this.report(this.sim.orderRepair(s.id), x, y, `-$${cost}`, COLORS.warn)) this.log(`В очереди: ${what} ${SERVER_TYPES[s.type].name}`, 'info');
  }

  private slotTooltip(ri: number, si: number): string {
    const rack = this.sim.racks[ri];
    const s = rack.slots[si];
    const far = this.isNear('rack', ri) ? '' : '\n(подойди к стойке)';
    const specs = (id: ServerTypeId) => {
      const t = SERVER_TYPES[id];
      return t.isLB
        ? `Порты: ${BALANCE.lbPorts}, пропускает ${BALANCE.lbThroughput} за интервал, ${t.power} кВт`
        : `CPU ${t.cpu}, RAM ${t.ram}, сеть ${t.net}, ${t.power} кВт`;
    };
    if (!s) {
      const t = SERVER_TYPES[this.selected];
      return `Пустой слот\nЛКМ — поставить ${t.name} за $${t.cost}\n${specs(t.id)}\nПКМ — продать пустую стойку${far}`;
    }
    const t = SERVER_TYPES[s.type];
    const job = this.sim.jobFor(s.id);
    if (!s.online) return `${t.name}: ${job?.started ? 'идёт монтаж' : 'ждёт монтажа в очереди'}`;
    const pool = this.sim.rackPool(ri);
    const jobText = job ? `\n${job.started ? 'Идёт' : 'В очереди'}: ${job.label}` : '';
    if (t.isLB) {
      const load = pool ? this.sim.poolLoad(pool).throughput : { used: 0, limit: 0 };
      return `Балансировщик пула ${pool?.name ?? '—'}\n${specs(s.type)}\nПоток сейчас ${load.used.toFixed(1)}, портов занято ${this.sim.portsUsed(s.id)}\nЛКМ — подключения клиентов\nПКМ — снять за +$${this.sim.sellPrice(s)}${jobText}${far}`;
    }
    const sell = `ПКМ — снять за +$${this.sim.sellPrice(s)}`;
    if (s.broken) return `${t.name}: СЛОМАН\nЛКМ — починить за $${this.sim.repairCost(s)}\n${sell}${jobText}${far}`;
    return `${t.name}: ${specs(s.type)}\nИзнос ${Math.round(s.wear)}% (на 100% сломается)\nЛКМ — обслужить за $${this.sim.repairCost(s)}: износ 0%\n${sell}${jobText}${far}`;
  }

  private coolerTooltip(ci: number): string {
    const c = this.sim.coolers[ci];
    if (!c) return '';
    const pool = this.sim.poolAt(c.pos);
    if (!pool) return 'Кондиционер: рядом нет пула';
    if (!c.online) return `Кондиционер для пула ${pool.name}: ждёт монтажа`;
    const spec = this.sim.spec(pool);
    return `Кондиционер пула ${pool.name}\nСерверы: ${spec.serverPower} кВт; холод: ${spec.coolers * BALANCE.coolerPower} кВт\n${spec.cooling > 0 ? `Нагрев за интервал: -${spec.cooling}` : 'НЕ СПРАВЛЯЕТСЯ: нужна большая мощность охлаждения'}`;
  }

  private onSlotClick(p: Phaser.Input.Pointer, ri: number, si: number) {
    if (this.placing || this.uiOpen || this.sim.gameOver || this.pauseMenu) return;
    if (!this.isNear('rack', ri)) {
      this.floatText(p.worldX, p.worldY, 'Подойди к стойке', COLORS.dim);
      return;
    }
    const server = this.sim.racks[ri].slots[si];
    if (p.rightButtonDown()) {
      if (server) this.report(this.sim.orderRemove(server.id), p.worldX, p.worldY, 'Демонтаж в очереди', COLORS.warn);
      else this.report(this.sim.orderRemoveRack(this.sim.racks[ri].id), p.worldX, p.worldY, 'Демонтаж стойки', COLORS.warn);
      return;
    }
    if (!server) this.orderInstall(ri, si, p.worldX, p.worldY);
    else if (server.type !== 'lb') this.orderRepair(server, p.worldX, p.worldY);
    else if (server.online) {
      this.hideTooltip();
      this.ports.open(server.id);
    }
  }

  // ---------- Серверы ----------

  private updateServers(dt: number) {
    for (const v of this.serverViews) {
      const s = v.server;
      const pool = this.sim.rackPool(v.rack);
      const load = pool ? this.sim.poolLoad(pool)[s.type === 'lb' ? 'throughput' : 'cpu'] : { used: 0, limit: 0 };
      const u = load.limit > 0 ? load.used / load.limit : 0;
      const working = this.sim.isWorking(s) && !!pool;
      const color = u < 0.75 ? 'led-green' : u < 0.999 ? 'led-yellow' : 'led-red';
      if (s.broken) {
        v.led.setTexture('led-red');
      } else if (!working || (pool.mode === 0 && s.type !== 'lb')) {
        v.led.setTexture('led-off');
      } else {
        const hz = 1 + 6 * u;
        const on = Math.sin((this.sim.time * hz + v.phase) * Math.PI * 2) > -0.3;
        v.led.setTexture(on ? color : 'led-off');
      }
      const barColor = u < 0.75 ? 0x3ef07a : u < 0.999 ? 0xffd23f : 0xff4d4d;
      v.bar.setSize(working && u > 0 ? Math.max(PX, Math.min(1, u) * SERVER_W * PX) : 0, PX - 1).setFillStyle(barColor);

      if (dt <= 0) continue;
      const rate = s.broken ? 8 : s.wear > 75 ? 1 : 0;
      if (rate > 0 && Math.random() < rate * dt) this.smoke(v.x - Math.random() * 20, v.y, s.broken);
    }

    const nf = (1 + Math.cos((this.sim.hour / 24) * Math.PI * 2)) / 2;
    this.night.setFillStyle(0x0a1030, (0.45 * Math.max(0, nf - 0.35)) / 0.65);

    this.rackTemps.forEach((t, ri) => {
      const heat = this.sim.rackPool(ri)?.heat ?? 0;
      t.setText(`${BALANCE.heatTemp[heat]}°C`).setColor(this.heatColor(heat));
      this.rackHalos[ri]?.setFillStyle(0xff3020, (heat / BALANCE.maxHeat) * 0.4);
    });
    this.drawCoolerRange();
    this.updateRackLabels();
  }

  private heatColor(heat: number): string {
    return heat <= 1 ? COLORS.dim : heat < BALANCE.maxHeat ? COLORS.warn : COLORS.bad;
  }

  private drawCoolerRange() {
    const g = this.rangeGfx;
    g.clear();
    let pos: Pos | null = null;
    if (this.placing === 'cooler' && this.placeGhost.visible) pos = { x: this.placeGhost.x, y: this.placeGhost.y };
    else if (this.hoverCooler >= 0) pos = this.sim.coolers[this.hoverCooler]?.pos ?? null;
    else if (this.near?.kind === 'cooler') pos = this.sim.coolers[this.near.index]?.pos ?? null;
    const pool = pos ? this.sim.poolAt(pos) : null;
    if (!pos || !pool) return;
    g.lineStyle(2, 0x9fd8ff, 0.7);
    this.sim.racks.forEach((rack, ri) => {
      if (this.sim.rackPool(ri)?.id !== pool.id) return;
      const r = objRect('rack', rack.pos);
      g.strokeRect(r.x - 8, r.y - 8, r.w + 16, r.h + 16);
      g.lineBetween(pos.x, pos.y - 10, rack.pos.x, rack.pos.y - 10);
    });
  }

  private updateJob(dt: number) {
    const g = this.jobGfx;
    g.clear();
    const job = this.sim.jobs[0];
    if (!job?.started) return;
    let at: Point | null = null;
    this.sim.racks.forEach((rack) => {
      const r = objRect('rack', rack.pos);
      const si = rack.slots.findIndex((s) => s?.id === job.target);
      if (si >= 0) at = { x: rack.pos.x, y: r.y + (SLOT_Y0 + si * SLOT_STEP) * PX };
      else if (rack.id === job.target) at = { x: rack.pos.x, y: r.y };
    });
    const cooler = this.sim.coolers.find((c) => c.id === job.target);
    if (cooler) at = { x: cooler.pos.x, y: cooler.pos.y - SIZE.cooler.h };
    if (!at) return;
    const { x, y } = at as Point;
    g.fillStyle(0x0b0d12).fillRect(x - 24, y - 7, 48, 6);
    g.fillStyle(0x3ef07a).fillRect(x - 23, y - 6, 46 * this.jobProgress(), 4);
    if (dt > 0 && Math.random() < dt * 4) this.smoke(x + Phaser.Math.Between(-16, 16), y + 8, false);
  }

  private jobProgress(): number {
    const job = this.sim.jobs[0];
    if (!job?.started) return 0;
    return job.startedTick !== undefined ? Math.min(1, (this.sim.ticks - job.startedTick) * 0.1 / BALANCE.installSeconds) : (job.total - job.left + this.sim.slotProgress) / job.total;
  }

  private smoke(x: number, y: number, dark: boolean) {
    const p = this.add
      .image(x, y, dark ? 'smoke-dark' : 'smoke')
      .setScale(PX)
      .setDepth(8)
      .setAlpha(0.9);
    this.tweens.add({
      targets: p,
      x: x + Phaser.Math.Between(-10, 14),
      y: y - Phaser.Math.Between(30, 55),
      alpha: 0,
      scale: PX * 2,
      duration: 1200,
      onComplete: () => p.destroy(),
    });
  }

  // ---------- Кондиционеры ----------

  private updateCoolers(dt: number) {
    const frame = Math.floor(this.animT * 12) % 2;
    const blink = Math.floor(this.animT * 4) % 2 === 0;
    this.coolerViews.forEach((v, i) => {
      const c = this.sim.coolers[i];
      if (!c) return;
      const on = c.online && !this.sim.isBusy(c.id);
      if (dt > 0 && on) v.img.setTexture(`cooler-${frame}`);

      const pool = this.sim.poolAt(c.pos);
      const ok = !pool || this.sim.spec(pool).cooling > 0;
      v.led.setTexture(!on ? 'led-off' : ok ? 'led-green' : blink ? 'led-red' : 'led-off');
      if (dt > 0 && on && Math.random() < dt * 5) this.coldPuff(v.x, v.y);
    });
  }

  private coldPuff(x: number, y: number) {
    const p = this.add.image(x + Phaser.Math.Between(-12, 12), y, 'cold').setScale(PX).setDepth(6).setAlpha(0.8);
    this.tweens.add({
      targets: p,
      x: p.x + Phaser.Math.Between(-40, 40),
      y: y + Phaser.Math.Between(20, 45),
      alpha: 0,
      duration: 900,
      onComplete: () => p.destroy(),
    });
  }

  // ---------- Расстановка стоек и кондиционеров ----------

  private setPlacing(kind: PlaceKind | null) {
    if (this.placing && !kind) this.hideTooltip();
    if (kind === 'rack' && this.sim.racks.length >= BALANCE.maxRacks) {
      this.log(`Больше ${BALANCE.maxRacks} стоек не влезет`, 'info');
      kind = null;
    }
    if (kind && this.uiOpen) kind = null;
    this.placing = kind;
    this.placeGhost.setVisible(false);
    this.placeFrame.setVisible(false);
    if (!kind) return;

    this.hover.setVisible(false);
    this.hideTooltip();
    this.placeGhost.setTexture(kind === 'rack' ? 'rack' : 'cooler-0');
    this.updatePlacement(this.input.activePointer);
  }

  private placePos(kind: PlaceKind, p: Phaser.Input.Pointer): Pos {
    return { x: Math.round(p.worldX / 6) * 6, y: Math.round((p.worldY + SIZE[kind].h / 2) / 6) * 6 };
  }

  private placeCheck(kind: PlaceKind, pos: Pos): string | null {
    const r = objRect(kind, pos);
    const minTop = kind === 'rack' ? ROOM.y + 72 : ROOM.y + 24;
    if (r.x < ROOM.x + 6 || r.x + r.w > WALL_X - 4 || r.y < minTop || r.y + r.h > ROOM.y + ROOM.h - 2) return 'Не помещается';
    const others: Rect[] = [
      ...this.sim.racks.map((k) => objRect('rack', k.pos)),
      ...this.sim.coolers.map((c) => objRect('cooler', c.pos)),
      objRect('desk', DESK),
    ];
    if (others.some((o) => overlap(r, o, 6))) return 'Место занято';
    const feet: Rect = { x: this.player.x - 9, y: this.player.y - 6, w: 18, h: 6 };
    if (overlap(footRect(kind, pos), feet, 2)) return 'Тут стоишь ты';
    return null;
  }

  private placeCost(kind: PlaceKind) {
    return kind === 'rack' ? BALANCE.rackCost : BALANCE.coolerCost;
  }

  private updatePlacement(p: Phaser.Input.Pointer) {
    if (!this.placing) return;
    const kind = this.placing;
    if (p.worldX < ROOM.x || p.worldY > PANEL_Y || p.worldY < HUD_H) {
      this.placeGhost.setVisible(false);
      this.placeFrame.setVisible(false);
      this.hideTooltip();
      return;
    }
    const pos = this.placePos(kind, p);
    const r = objRect(kind, pos);
    const problem = this.placeCheck(kind, pos);
    const cost = this.placeCost(kind);
    const afford = this.sim.money >= cost;
    const ok = !problem && afford;
    this.placeGhost.setPosition(pos.x, pos.y).setVisible(true);
    this.placeFrame
      .setPosition(r.x - 4, r.y - 4)
      .setSize(r.w + 8, r.h + 8)
      .setStrokeStyle(2, ok ? 0x3ef07a : 0xff4d4d)
      .setVisible(true);
    const what = kind === 'rack' ? 'стойку' : 'кондиционер';
    this.showTooltip(
      problem ?? (!afford ? `Нужно $${cost}` : `ЛКМ — поставить ${what} за $${cost}\n${kind === 'rack' ? `Ближайший пул: ${this.rackPoolAt(pos)}` : `Пул ближайшей стойки: ${this.sim.poolAt(pos)?.name ?? 'нет'}`}\nПКМ / Esc — отмена`),
    );
  }

  private rackPoolAt(pos: Pos): string {
    const heads = this.sim.pools.map((pool) => {
      const rack = this.sim.racks.find((r) => r.slots.some((server) => server?.id === pool.id));
      return { pool, distance: rack ? Phaser.Math.Distance.Between(pos.x, pos.y, rack.pos.x, rack.pos.y) : Infinity };
    }).sort((a, b) => a.distance - b.distance);
    return heads[0]?.pool.name ?? 'нет';
  }

  private onScenePointerDown(p: Phaser.Input.Pointer) {
    if (!this.placing || this.sim.gameOver) return;
    if (p.rightButtonDown()) {
      this.setPlacing(null);
      return;
    }
    if (p.worldY >= PANEL_Y || p.worldX < ROOM.x || p.worldY < HUD_H) return;
    const kind = this.placing;
    const pos = this.placePos(kind, p);
    const problem = this.placeCheck(kind, pos);
    if (problem) {
      this.floatText(p.worldX, p.worldY, problem, COLORS.bad);
      return;
    }
    const err = kind === 'rack' ? this.sim.orderRack(pos) : this.sim.orderCooler(pos);
    if (!this.report(err, p.worldX, p.worldY, `-$${this.placeCost(kind)}`, COLORS.warn)) return;
    this.log(kind === 'rack' ? 'Сборка стойки в очереди' : 'Монтаж кондиционера в очереди', 'info');
    this.setPlacing(null);
  }

  // ---------- Пакеты ----------

  private spawnPackets(dt: number) {
    if (dt <= 0) return;
    this.packetBudget += Math.min(30, this.sim.demandTotal) * dt;
    while (this.packetBudget >= 1) {
      this.packetBudget -= 1;
      this.spawnPacket();
    }
  }

  private spawnPacket() {
    const sim = this.sim;
    let r = Math.random() * sim.demandTotal;
    let pool: Pool | null = null;
    for (const p of sim.pools) {
      const flow = sim.poolLoad(p).throughput.used;
      if (r < flow) {
        pool = p;
        break;
      }
      r -= flow;
    }
    const racks = sim.racks
      .map((_, i) => i)
      .filter((i) => pool && sim.rackPool(i)?.id === pool.id && sim.racks[i].slots.some((s) => s && s.type !== 'lb' && sim.isWorking(s)));
    const bad = racks.length === 0;
    const path = bad ? [CLOUD_OUT, { x: TRAY_X, y: CLOUD_OUT.y }] : this.paths[racks[Math.floor(Math.random() * racks.length)]];
    if (!path) return;

    const lengths = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.y - path[i].y));
    const len = lengths.reduce((a, b) => a + b, 0);
    const img = this.add.image(path[0].x, path[0].y, 'packet').setScale(PX).setDepth(6);
    const state = { d: 0 };

    this.tweens.add({
      targets: state,
      d: len,
      duration: (len / 260) * 1000,
      onUpdate: () => {
        let d = state.d;
        for (let i = 0; i < lengths.length; i++) {
          if (d <= lengths[i] || i === lengths.length - 1) {
            const k = lengths[i] > 0 ? Math.min(1, d / lengths[i]) : 1;
            img.setPosition(path[i].x + (path[i + 1].x - path[i].x) * k, path[i].y + (path[i + 1].y - path[i].y) * k);
            return;
          }
          d -= lengths[i];
        }
      },
      onComplete: () => {
        if (!bad) {
          img.destroy();
          return;
        }
        img.setTexture('packet-bad');
        this.tweens.add({
          targets: img,
          x: Math.max(TRAY_X - 4, img.x + Phaser.Math.Between(-24, 24)),
          y: img.y + 40,
          alpha: 0,
          duration: 500,
          onComplete: () => img.destroy(),
        });
      },
    });
  }

  // ---------- HUD ----------

  private drawHud() {
    const g = this.add.graphics().setDepth(9);
    g.fillStyle(0x0b0d12).fillRect(0, 0, GAME_W, HUD_H);
    g.fillStyle(0x1f2430).fillRect(0, HUD_H - 2, GAME_W, 2);
    this.hudBars = this.add.graphics().setDepth(10);

    this.moneyText = this.text(16, 5, '', 16, COLORS.good).setDepth(10).setInteractive();
    this.moneyText.on('pointerover', () => this.showTooltip(`Красный: баланс меньше аренды $${this.sim.rent}.\nАренда списывается в конце дня.`));
    this.moneyText.on('pointerout', () => this.hideTooltip());
    this.rentText = this.text(16, 31, '', 8, COLORS.dim).setDepth(10);
    this.flowText = this.text(112, 31, '', 8, COLORS.dim).setDepth(10).setInteractive();
    this.flowText.on('pointerover', () => { const p = this.sim.plan; this.showTooltip(`Прогноз текущего интервала:\nОплата $${p.result.revenue.toFixed(1)}\nПотери $${p.result.penalty.toFixed(1)}\nПитание и обслуживание $${p.bellman.path[0].cost.toFixed(1)}\nАренда и покупки учитываются отдельно.`); });
    this.flowText.on('pointerout', () => this.hideTooltip());

    const flowTitle = this.text(210, 8, 'ПОТОК: ПЛАН ИНТ.', 8, COLORS.dim).setDepth(10).setInteractive();
    flowTitle.on('pointerover', () => this.showTooltip('План действует до конца интервала.\nПосле продажи или монтажа расчёт\nобновится на следующей границе.'));
    flowTitle.on('pointerout', () => this.hideTooltip());
    this.loadText = this.text(210, 34, '', 8, COLORS.text).setDepth(10);

    this.text(450, 8, 'ОБРАБОТАНО ЗА ДЕНЬ', 8, COLORS.dim).setDepth(10);
    this.shareText = this.text(450, 22, '', 16, COLORS.good).setDepth(10);

    this.slotText = this.text(620, 8, '', 8, COLORS.dim).setDepth(10);
    this.slotLeft = this.text(620, 34, '', 8, COLORS.text).setDepth(10);

    this.clockText = this.text(790, 8, '', 8, COLORS.text).setDepth(10);
    this.clientsText = this.text(790, 26, '', 8, COLORS.text).setDepth(10);

    const strip = (x: number, y: number, color: string) =>
      this.text(x, y, '', 8, color).setDepth(10).setBackgroundColor('#0b0d12').setPadding(4, 3, 4, 3);
    this.adviceText = strip(ROOM.x + 6, HUD_H + 24, COLORS.bad).setInteractive();
    this.adviceText.on('pointerover', () => { const advice = this.sim.advice(); if (advice) this.showTooltip(advice.text); });
    this.adviceText.on('pointerout', () => this.hideTooltip());
    this.goalText = strip(ROOM.x + 6, HUD_H + 4, COLORS.good);
    this.peakText = strip(GAME_W - 6, HUD_H + 4, COLORS.warn).setOrigin(1, 0);
  }

  private drawSide() {
    for (let i = 0; i < BALANCE.maxPools; i++) {
      const t = this.text(POOLS.x, POOLS.y + i * POOLS.step, '', 8, COLORS.dim).setDepth(10).setInteractive();
      t.on('pointerover', () => { const pool = this.sim.pools[i]; this.showTooltip(pool ? `БЕЛЛМАН: ПУЛ ${pool.name}\n${explainPoolMode(this.sim.plan, pool.id)}` : 'Пул ещё не построен'); });
      t.on('pointerout', () => this.hideTooltip());
      this.poolTexts.push(t);
    }
    const { x, y } = SIDE;
    this.text(x, y, 'ПИТАНИЕ, кВт', 8, COLORS.dim).setDepth(10);
    this.powerText = this.text(x, y + 30, '', 8, COLORS.text).setDepth(10);
    this.supplyButton = this.text(x, y + 46, '', 8, COLORS.text)
      .setDepth(10)
      .setPadding(5, 5, 5, 5)
      .setBackgroundColor('#141821')
      .setInteractive({ useHandCursor: true });
    this.supplyButton.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.uiOpen || this.pauseMenu) return;
      const err = this.sim.orderSupply();
      this.floatText(p.worldX + 60, p.worldY, err ? ORDER_ERROR_TEXT[err] : `-$${BALANCE.supplyStepCost}`, err ? COLORS.bad : COLORS.warn);
      if (!err) this.log('В очереди: ввод питания', 'info');
    });
    this.supplyButton.on('pointerover', () => this.showTooltip('Расширить ввод питания:\nконтроллерам доступны\nболее мощные режимы.\nРабота: 3 игровые секунды'));
    this.supplyButton.on('pointerout', () => this.hideTooltip());

    this.jobsTitle = this.text(x, y + 84, '', 8, COLORS.dim).setDepth(10);
    this.jobsText = this.text(x, y + 112, '', 8, COLORS.text).setDepth(10);
  }

  private bar(x: number, y: number, w: number, k: number, color: number, h = 10) {
    this.hudBars.fillStyle(0x1f2430).fillRect(x, y, w, h);
    this.hudBars.fillStyle(color).fillRect(x, y, Phaser.Math.Clamp(k, 0, 1) * w, h);
  }

  private updateHud() {
    const s = this.sim;
    this.hudBars.clear();
    const balance = `$${Math.floor(s.money)}`;
    this.moneyText.setFontSize(balance.length > 10 ? 12 : 16).setText(balance).setColor(s.money >= s.rent ? COLORS.good : COLORS.bad);
    this.rentText.setText(`Аренда $${s.rent}`);
    const net = Math.round(s.netNow);
    this.flowText.setText(`${net >= 0 ? '+' : ''}${net}$/инт.`).setColor(net >= 0 ? COLORS.dim : COLORS.bad);

    const demand = s.demandTotal;
    const lost = Math.max(0, demand - s.servedTotal);
    this.bar(210, 20, 200, 1, demand > 0 ? 0xff4d4d : 0x1f2430);
    if (demand > 0) this.hudBars.fillStyle(0x3ef07a).fillRect(210, 20, (200 * s.servedTotal) / demand, 10);
    this.loadText.setText(`${s.servedTotal.toFixed(1)} из ${demand.toFixed(1)}${lost > 0.05 ? `, потеря ${lost.toFixed(1)}` : ''}`);
    this.loadText.setColor(lost > 0.05 ? COLORS.bad : COLORS.text);

    const share = s.todayShare * 100;
    this.shareText.setText(s.today.demand > 0 ? `${share.toFixed(0)}%` : '—').setColor(s.today.demand === 0 ? COLORS.dim : share >= 95 ? COLORS.good : share >= 80 ? COLORS.warn : COLORS.bad);

    this.slotText.setText(`ИНТЕРВАЛ ${s.daySlot + 1}/${BALANCE.slotsPerDay}`);
    this.bar(620, 20, 140, s.slotProgress, 0x7cf0ff);
    this.slotLeft.setText(`ещё ${Math.ceil((1 - s.slotProgress) * SLOT_SEC)} с`);

    const hh = Math.floor(s.hour);
    const mm = Math.floor((s.hour - hh) * 6) * 10;
    this.clockText.setText(`ДЕНЬ ${Math.min(s.day, BALANCE.runDays)}/${BALANCE.runDays} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    this.clientsText.setText(`КОНТР.${s.contracts.length} ПИСЕМ ${s.offers.length}`).setColor(s.offers.length > 0 ? COLORS.warn : COLORS.text);

    this.goalText.setText(this.goalLine());
    const adv = s.advice();
    if (adv) {
      const color = adv.level === 'bad' ? COLORS.bad : adv.level === 'warn' ? COLORS.warn : COLORS.accent;
      let text = `${adv.level === 'info' ? '' : '! '}${adv.text}`;
      if (text.length > 92) text = text.slice(0, 91) + '…';
      if (this.adviceText.text !== text) this.adviceText.setText(text);
      this.adviceText.setColor(color).setVisible(true);
    } else {
      this.adviceText.setVisible(false);
    }
    const curve = BALANCE.dayCurve;
    const peak = s.contracts.filter((c) => c.day === s.day).reduce((a, c) => a + s.forecast(c, curve.indexOf(Math.max(...curve))), 0);
    this.peakText.setText(`ПИК 20-24ч: ~${peak.toFixed(0)}`).setColor(s.daySlot === 2 || s.daySlot === 3 ? COLORS.warn : COLORS.dim);

    this.updatePools();

    const { x, y, w } = SIDE;
    const pk = s.powerNow / s.supply;
    this.bar(x, y + 14, w, pk, pk < 0.8 ? 0xffd23f : pk < 0.95 ? 0xff9a3f : 0xff4d4d);
    this.powerText.setText(`${s.powerNow.toFixed(1)} / ${s.supply} кВт`);
    const maxed = s.plannedSupply >= BALANCE.maxSupply;
    this.supplyButton
      .setText(maxed ? 'Ввод: максимум' : `+${BALANCE.supplyStep} кВт  $${BALANCE.supplyStepCost}`)
      .setColor(!maxed && s.money >= BALANCE.supplyStepCost ? COLORS.text : COLORS.faint);

    this.jobsTitle.setText(`РАБОТЫ ${s.jobs.length}/${BALANCE.maxJobs}`);
    const short = (t: string) => (t.length > 19 ? `${t.slice(0, 18)}…` : t);
    const job = s.jobs[0];
    const queue = job ? [short(`${job.started ? '>' : '…'}${job.label}`), job.startedTick !== undefined ? `ещё ${Math.max(0, Math.ceil(BALANCE.installSeconds - (s.ticks - job.startedTick) * 0.1))} с игров.` : 'до границы интервала', `в очереди: ${s.jobs.length - 1}`] : [];
    this.jobsText.setText(queue.join('\n') || 'нет').setColor(s.jobs.length ? COLORS.text : COLORS.faint);

    for (const c of this.shopCards) {
      const cost = c.id === 'rack' || c.id === 'cooler' ? this.placeCost(c.id) : SERVER_TYPES[c.id].cost;
      const sel = c.id === 'rack' || c.id === 'cooler' ? this.placing === c.id : c.id === this.selected && !this.placing;
      c.frame.setStrokeStyle(2, sel ? 0x7cf0ff : 0x2a2f3b);
      c.frame.setAlpha(s.money >= cost ? 1 : 0.55);
    }
    for (const b of this.speedButtons) b.text.setColor(b.speed === this.speed ? COLORS.text : COLORS.dim).setBackgroundColor(b.speed === this.speed ? '#1f5a4a' : '#141821');
  }

  private updatePools() {
    this.poolTexts.forEach((t, i) => {
      const pool = this.sim.pools[i];
      if (!pool) {
        t.setText(`ПУЛ ${'AB'[i]}: нет\n\nкупи стойку\nи балансировщик`).setColor(COLORS.faint);
        return;
      }
      const load = this.sim.poolLoad(pool);
      const val = (l: { used: number; limit: number }) => `${l.used.toFixed(1)}/${l.limit.toFixed(1)}`;
      t.setText(`${pool.name} ${MODES[pool.mode].name}\nнагрев ${pool.heat}/${BALANCE.maxHeat} ${BALANCE.heatTemp[pool.heat]}°C\nCPU ${val(load.cpu)}\nRAM ${val(load.ram)}\nСЕТ ${val(load.net)}`);
      t.setColor(pool.heat >= BALANCE.maxHeat ? COLORS.bad : MODE_COLOR[pool.mode]);
      [load.cpu, load.ram, load.net].forEach((l, k) => {
        const u = l.limit > 0 ? l.used / l.limit : 0;
        this.bar(POOLS.x + 118, t.y + 25 + k * 12, POOLS.w - 118, u, u < 0.75 ? 0x3ef07a : u < 0.999 ? 0xffd23f : 0xff4d4d, 7);
      });
    });
  }

  private goalLine(): string {
    const s = this.sim;
    const c = s.contracts.find((k) => k.final);
    const norm = `${Math.round(BALANCE.finalMinShare * 100)}%`;
    if (c && c.day === s.day) return `ФИНАЛ: ГосОблако обработано ${Math.round(s.shareOf(c) * 100)}% при норме ${norm}`;
    if (c) return `ФИНАЛ в день ${BALANCE.runDays}: обработать ${norm} запросов ГосОблака`;
    if (s.offers.some((o) => o.final)) return 'ФИНАЛ: ГосОблако ждёт ответа на письмо';
    if (s.day < BALANCE.finalOfferDay) return `День ${BALANCE.finalOfferDay}: напишет крупный клиент. Готовь мощность`;
    return 'Финальный контракт не подписан';
  }

  // ---------- Нижняя панель ----------

  private drawPanel() {
    const g = this.add.graphics().setDepth(9);
    g.fillStyle(0x0b0d12).fillRect(0, PANEL_Y, GAME_W, GAME_H - PANEL_Y);
    g.fillStyle(0x1f2430).fillRect(0, PANEL_Y, GAME_W, 2);

    const info: Record<ShopId, { name: string; cost: number; stats: string; icon: string }> = {
      basic: { name: 'Basic', cost: SERVER_TYPES.basic.cost, stats: 'CPU12 RAM16', icon: 'server-basic' },
      pro: { name: 'Pro', cost: SERVER_TYPES.pro.cost, stats: 'CPU48 RAM24', icon: 'server-pro' },
      lb: { name: 'Балансир', cost: SERVER_TYPES.lb.cost, stats: `${BALANCE.lbPorts} порта`, icon: 'server-lb' },
      rack: { name: 'Стойка', cost: BALANCE.rackCost, stats: `6 слотов`, icon: 'rack' },
      cooler: { name: 'Кондиц.', cost: BALANCE.coolerCost, stats: 'нагрев -1', icon: 'cooler-0' },
    };
    SHOP.forEach((id, i) => {
      const x = 8 + i * 108;
      const y = PANEL_Y + 10;
      const it = info[id];
      const frame = this.add
        .rectangle(x, y, 104, 62, 0x141821)
        .setOrigin(0)
        .setDepth(10)
        .setInteractive({ useHandCursor: true });
      frame.on('pointerdown', () => this.select(id));
      frame.on('pointerover', () => this.showTooltip(this.shopTooltip(id)));
      frame.on('pointerout', () => this.hideTooltip());
      this.shopCards.push({ id, frame });
      const icon = this.add.image(x + 6, y + 8, it.icon).setOrigin(0).setDepth(11);
      if (id === 'rack') icon.setDisplaySize(8, 18);
      if (id === 'cooler') icon.setDisplaySize(12, 14);
      this.text(x + 26, y + 8, it.name, 8, COLORS.text).setDepth(11);
      this.text(x + 26, y + 24, `[${i + 1}] $${it.cost}`, 8, COLORS.warn).setDepth(11);
      this.text(x + 6, y + 44, it.stats, 8, COLORS.dim).setDepth(11);
    });

    const labels = ['II', '1x', '2x', '4x'];
    SPEEDS.forEach((sp, i) => {
      const b = this.text(552 + i * 36, PANEL_Y + 10, labels[i], 8, COLORS.dim)
        .setDepth(10)
        .setPadding(5, 6, 5, 6)
        .setBackgroundColor('#141821')
        .setInteractive({ useHandCursor: true });
      b.on('pointerdown', () => this.setSpeed(sp));
      this.speedButtons.push({ speed: sp, text: b });
    });
    this.text(552, PANEL_Y + 38, 'Пробел: пауза', 8, COLORS.faint).setDepth(10);
    this.text(552, PANEL_Y + 52, 'Esc меню', 8, COLORS.faint).setDepth(10);

    for (let i = 0; i < 4; i++) {
      this.logText.push(this.text(720, PANEL_Y + 10 + i * 16, '', 8, COLORS.dim).setDepth(10));
    }
  }

  private shopTooltip(id: ShopId): string {
    switch (id) {
      case 'basic':
      case 'pro': {
        const t = SERVER_TYPES[id];
        return `${t.name}: CPU ${t.cpu}, RAM ${t.ram}, сеть ${t.net}\n${t.power} кВт в обычном режиме.\n${id === 'pro' ? 'Много CPU: для вычислений.' : 'Много RAM на доллар: для веба.'}\nВыбери и поставь у стойки (E).`;
      }
      case 'lb':
        return `Балансировщик: создаёт второй пул.\n${BALANCE.lbPorts} порта для клиентов,\n${BALANCE.lbThroughput} единиц потока за интервал.\nСтойки без своего балансировщика\nприсоединяются к ближайшему пулу.`;
      case 'rack':
        return `Стойка: ${BALANCE.rackSlots} слотов, аренда $${BALANCE.rentPerRack} в день.\nПустую можно продать за $${Math.round(BALANCE.rackCost * BALANCE.sellRefund)}.\nПКМ по корпусу или пустому слоту.`;
      case 'cooler':
        return `Кондиционер: нагрев ближайшего пула\nна 1 уровень меньше за интервал.\nОдин держит ${BALANCE.coolerPower} кВт серверов.`;
    }
  }

  private select(id: ShopId) {
    if (id === 'rack' || id === 'cooler') {
      this.setPlacing(this.placing === id ? null : id);
      return;
    }
    this.selected = id;
    this.setPlacing(null);
    this.log(`Выбрано: ${SERVER_TYPES[id].name} — подойди к стойке и нажми E`, 'info');
  }

  private setSpeed(sp: number) {
    this.speed = sp;
    if (sp === 0) this.tweens.pauseAll();
    else {
      this.tweens.resumeAll();
      this.tweens.timeScale = sp;
    }
  }

  private log(text: string, kind: SimEventKind) {
    this.logLines.unshift({ text, kind });
    this.logLines.length = Math.min(this.logLines.length, this.logText.length);
    const color: Record<SimEventKind, string> = {
      mail: COLORS.accent,
      'contract-ok': COLORS.good,
      'contract-bad': COLORS.bad,
      bankrupt: COLORS.bad,
      warning: COLORS.warn,
      info: COLORS.dim,
      interval: COLORS.dim,
      'new-day': COLORS.text,
      finished: COLORS.good,
    };
    this.logText.forEach((t, i) => {
      const line = this.logLines[i];
      const s = line ? line.text : '';
      t.setText(s.length > 29 ? s.slice(0, 28) + '…' : s);
      t.setColor(line ? color[line.kind] : COLORS.dim);
      t.setAlpha(1 - i * 0.2);
    });
  }

  // ---------- Мелочи ----------

  private text(x: number, y: number, s: string, size: number, color: string) {
    return this.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, lineSpacing: 4 });
  }

  private showTooltip(s: string) {
    const p = this.input.activePointer;
    if (this.tooltip.text !== s) this.tooltip.setText(s);
    this.tooltip.setVisible(true);
    const x = Math.max(4, Math.min(p.worldX + 14, GAME_W - this.tooltip.width - 4));
    const y = Math.max(4, Math.min(p.worldY + 14, PANEL_Y - this.tooltip.height - 4));
    this.tooltip.setPosition(x, y);
  }

  private hideTooltip() {
    this.tooltip.setVisible(false);
  }

  private updateFloats(dt: number) {
    this.floats = this.floats.filter((f) => {
      f.left -= dt;
      f.t.setY(f.t.y - 34 * dt).setAlpha(Math.min(1, f.left * 1.5));
      if (f.left > 0) return true;
      f.t.destroy();
      return false;
    });
  }

  private floatText(x: number, y: number, s: string, color: string) {
    const t = this.text(x, y - 10, s, 8, color).setOrigin(0.5).setDepth(21);
    t.setX(Phaser.Math.Clamp(x, t.width / 2 + 4, GAME_W - t.width / 2 - 4));
    this.floats.push({ t, left: 1.4 });
  }

  private showGameOver() {
    this.gameOverShown = true;
    this.hideTooltip();
    this.setPlacing(null);
    this.laptop.close();
    this.ports.close();
    const s = this.sim;
    const title = s.bankrupt ? 'БАНКРОТ' : s.victory ? 'ПОБЕДА' : 'ФИНАЛ НЕ ВЫПОЛНЕН';
    this.add.rectangle(0, 0, GAME_W, GAME_H, 0x000000, 0.6).setOrigin(0).setDepth(50);
    this.text(GAME_W / 2, GAME_H / 2, title, 16, s.victory ? COLORS.good : s.bankrupt ? COLORS.bad : COLORS.warn).setOrigin(0.5).setDepth(51);

    const result = { ...s.result(), replay: s.replayData() };
    this.time.delayedCall(1800, () => {
      this.tweens.resumeAll();
      this.tweens.timeScale = 1;
      this.scene.start('results', result);
    });
  }
}
