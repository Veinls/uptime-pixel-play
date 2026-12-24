import Phaser from 'phaser';
import { GAME_H, GAME_W, PX } from '../config';
import { clearSave, hasSave } from '../game/save';
import type { GameStartData } from '../game/types';
import * as api from '../net/api';
import { openAuth } from '../ui/AuthOverlay';
import { ButtonList, PxButton, UI, pxPanel, pxShade, pxText } from '../ui/pixel';
import { RACK_H, RACK_W, SERVER_H, SLOT_STEP, SLOT_Y0 } from './BootScene';

const BTN_W = 320;
const BTN_STEP = 40;

interface Modal {
  root: Phaser.GameObjects.Container;
  list: ButtonList;
  onEsc: () => void;
}

export class MenuScene extends Phaser.Scene {
  private list!: ButtonList;
  private btnContinue!: PxButton;
  private btnAuth!: PxButton;
  private userText!: Phaser.GameObjects.Text;
  private offlineText!: Phaser.GameObjects.Text;
  private modal: Modal | null = null;

  private targets: Array<{ x: number; y: number }> = [];

  private bg!: Phaser.GameObjects.Container;

  constructor() {
    super('menu');
  }

  create() {
    this.modal = null;
    this.targets = [];
    this.bg = this.add.container(0, 0);
    this.drawBackground();

    this.add.rectangle(0, 0, GAME_W, GAME_H, UI.bg, 0.55).setOrigin(0);

    const cx = GAME_W / 2;
    pxText(this, cx + 3, 93, 'UPTIME PIXEL PLAY', 16, '#0b0d12').setOrigin(0.5).setScale(2);
    pxText(this, cx, 90, 'UPTIME PIXEL PLAY', 16, UI.accent).setOrigin(0.5).setScale(2);
    pxText(this, cx, 136, 'симулятор дата-центра', 8, UI.dim).setOrigin(0.5);

    const y0 = 200;
    this.btnContinue = new PxButton(this, cx, y0, BTN_W, 'Продолжить', () => this.startGame('continue'), UI.good);
    const btnNew = new PxButton(this, cx, y0 + BTN_STEP, BTN_W, 'Новая игра', () => this.newGame());
    const btnTop = new PxButton(this, cx, y0 + BTN_STEP * 2, BTN_W, 'Таблица лидеров', () =>
      this.scene.start('leaderboard'),
    );
    this.btnAuth = new PxButton(this, cx, y0 + BTN_STEP * 3, BTN_W, '', () => this.authAction());
    const btnHelp = new PxButton(this, cx, y0 + BTN_STEP * 4, BTN_W, 'Как играть', () => this.showHelp());
    this.list = new ButtonList([this.btnContinue, btnNew, btnTop, this.btnAuth, btnHelp]);
    this.list.bindKeys(this);

    const saved = hasSave();
    this.btnContinue.setVisible(saved);

    if (!saved) {
      [btnNew, btnTop, this.btnAuth, btnHelp].forEach((b) => (b.root.y -= BTN_STEP));
    }
    this.list.fix();

    pxText(this, cx, GAME_H - 24, 'стрелки - выбор   Enter - ок', 8, UI.faint).setOrigin(0.5);

    this.userText = pxText(this, GAME_W - 16, 16, '', 8, UI.dim).setOrigin(1, 0);
    this.offlineText = pxText(this, 16, 16, '', 8, UI.warn);
    this.refreshAuth();

    void api.checkSession().then(() => {
      if (this.sys.isActive()) this.refreshAuth();
    });

    this.input.keyboard?.on('keydown-ESC', () => this.modal?.onEsc());
  }

  // ---------- Действия ----------

  private startGame(mode: GameStartData['mode']) {
    const data: GameStartData = { mode };
    this.scene.start('game', data);
  }

  private newGame() {
    if (!hasSave()) {
      this.startGame('new');
      return;
    }
    this.confirm('Начать заново?\n\nТекущее сохранение\nбудет удалено.', () => {
      clearSave();
      this.startGame('new');
    });
  }

  private authAction() {
    if (api.currentUser()) {
      void api.logout().then(() => this.refreshAuth());
      this.refreshAuth();
      return;
    }
    this.list.active = false;
    openAuth(this, {
      onSuccess: () => {
        this.list.active = true;
        this.refreshAuth();
      },
      onCancel: () => {
        this.list.active = true;
      },
    });
  }

  private refreshAuth() {
    const u = api.currentUser();
    this.btnAuth.setText(u ? `Выйти (${u.username})` : 'Войти / Регистрация');
    this.userText.setText(u ? `игрок: ${u.username}` : 'гость');
    this.userText.setColor(u ? UI.good : UI.dim);
    this.offlineText.setText(api.isOnline() === false ? 'оффлайн: сервер рекордов недоступен' : '');
  }

  // ---------- Окна ----------

  private openModal(w: number, h: number, buttons: Array<[string, () => void, string?]>, onEsc: () => void) {
    const cx = GAME_W / 2;
    const x = cx - w / 2;
    const y = (GAME_H - h) / 2;
    const root = this.add.container(0, 0).setDepth(30);
    root.add(pxShade(this, GAME_W, GAME_H, 0.6));
    root.add(pxPanel(this, x, y, w, h, UI.borderHi));

    const bw = 150;
    const gap = 16;
    const total = buttons.length * bw + (buttons.length - 1) * gap;
    const btns = buttons.map(([label, fn, color], i) => {
      const b = new PxButton(this, cx - total / 2 + bw / 2 + i * (bw + gap), y + h - 30, bw, label, fn, color);
      root.add(b.root);
      return b;
    });
    const list = new ButtonList(btns, true);
    const off = list.bindKeys(this);
    this.list.active = false;
    const modal: Modal = {
      root,
      list,
      onEsc,
    };
    this.modal = modal;
    root.once('destroy', off);
    return { root, x, y };
  }

  private closeModal() {
    if (!this.modal) return;
    const m = this.modal;
    this.modal = null;
    m.list.active = false;

    this.time.delayedCall(0, () => {
      m.root.destroy();
      this.list.active = true;
    });
  }

  private confirm(text: string, onYes: () => void) {
    const { root, y } = this.openModal(
      420,
      170,
      [
        ['Да', () => onYes(), UI.bad],
        ['Нет', () => this.closeModal()],
      ],
      () => this.closeModal(),
    );
    root.add(pxText(this, GAME_W / 2, y + 30, text, 8, UI.text).setOrigin(0.5, 0).setAlign('center'));

    this.modal?.list.select(1);
  }

  private showHelp() {
    const w = 640;
    const h = 420;
    const { root, x, y } = this.openModal(w, h, [['Понятно', () => this.closeModal()]], () => this.closeModal());
    root.add(pxText(this, GAME_W / 2, y + 22, 'КАК ИГРАТЬ', 16, UI.accent).setOrigin(0.5, 0));

    const lx = x + 28;
    root.add(pxText(this, lx, y + 60, 'УПРАВЛЕНИЕ', 8, UI.warn));
    const keys: Array<[string, string]> = [
      ['WASD/стрелки', 'ходить'],
      ['E', 'действие у стола и стойки'],
      ['ЛКМ / ПКМ', 'поставить, обслужить, порты / снять'],
      ['1-5', 'сервер, балансир, стойка, кондиционер'],
      ['Пробел', 'пауза: можно ходить и планировать'],
      ['Esc', 'меню / отмена'],
    ];
    keys.forEach(([k, v], i) => {
      root.add(pxText(this, lx, y + 84 + i * 20, k, 8, UI.accent));
      root.add(pxText(this, lx + 136, y + 84 + i * 20, v, 8, UI.text));
    });

    root.add(pxText(this, lx, y + 210, 'ИГРОВОЙ ЦИКЛ', 8, UI.warn));
    const loop = ['письма', 'порты', 'серверы', 'холод', 'пик', 'продление'];
    let px = lx;
    loop.forEach((s, i) => {
      const t = pxText(this, px, y + 232, s, 8, UI.good);
      root.add(t);
      px += t.width;
      if (i < loop.length - 1) {
        root.add(pxText(this, px + 6, y + 232, '>', 8, UI.faint));
        px += 24;
      }
    });
    root.add(
      pxText(
        this,
        lx,
        y + 258,
        'Подпиши контракт и подключи клиента к порту балансировщика.\n' +
          'Режимы серверов на три интервала вперёд выбирает метод\n' +
          'Беллмана, запросы между пулами делит симплекс-метод. Твоё\n' +
          'дело — железо, питание, охлаждение и подключения. Обработал\n' +
          'мало запросов за день — клиент не продлит контракт.',
        8,
        UI.dim,
      ),
    );
  }

  // ---------- Живой фон ----------

  private drawBackground() {
    const tile = 16 * PX;
    for (let y = 0; y < GAME_H; y += tile) {
      for (let x = 0; x < GAME_W; x += tile) this.bg.add(this.add.image(x, y, 'floor').setOrigin(0).setScale(PX));
    }

    for (const rx of [20, 96, 804, 880]) this.drawRack(rx, 60);
    for (const rx of [20, 96, 172, 728, 804, 880]) this.drawRack(rx, 290);

    const cloud = this.add.image(GAME_W / 2, 30, 'cloud').setScale(PX).setAlpha(0.5);
    this.bg.add(cloud);
    this.tweens.add({ targets: cloud, y: 36, duration: 1800, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    this.time.addEvent({ delay: 160, loop: true, callback: () => this.sendPacket(cloud.x, cloud.y + 10) });

    const tech = this.add.image(120, GAME_H - 70, 'tech-idle').setScale(PX).setOrigin(0.5, 1);
    this.bg.add(tech);
    let frame = 0;
    this.time.addEvent({
      delay: 180,
      loop: true,
      callback: () => {
        frame ^= 1;
        tech.setTexture(frame ? 'tech-walk' : 'tech-idle');
      },
    });
    const walk = (toRight: boolean) => {
      tech.setFlipX(!toRight);
      this.tweens.add({
        targets: tech,
        x: toRight ? GAME_W - 120 : 120,
        duration: 9000,
        delay: 600,
        onComplete: () => walk(!toRight),
      });
    };
    walk(true);
  }

  private drawRack(x: number, y: number) {
    this.bg.add(this.add.image(x, y, 'rack').setOrigin(0).setScale(PX));
    this.targets.push({ x: x + (RACK_W * PX) / 2, y });

    const n = Phaser.Math.Between(4, 6);
    for (let i = 0; i < n; i++) {
      const sy = y + (SLOT_Y0 + i * SLOT_STEP) * PX;
      if (sy + SERVER_H * PX > y + (RACK_H - 2) * PX) break;
      const key = Math.random() < 0.3 ? 'server-pro' : 'server-basic';
      this.bg.add(this.add.image(x + 2 * PX, sy, key).setOrigin(0).setScale(PX));

      const led = this.add.image(x + 4 * PX, sy + 2 * PX, 'led-green').setOrigin(0).setScale(PX);
      this.bg.add(led);
      const r = Math.random();
      if (r < 0.08) led.setTexture('led-yellow');
      this.time.addEvent({
        delay: Phaser.Math.Between(120, 700),
        loop: true,
        callback: () => led.setTexture(led.texture.key === 'led-off' ? (r < 0.08 ? 'led-yellow' : 'led-green') : 'led-off'),
      });
    }
  }

  private sendPacket(fromX: number, fromY: number) {
    if (!this.targets.length) return;
    const t = Phaser.Utils.Array.GetRandom(this.targets);
    const p = this.add.image(fromX + Phaser.Math.Between(-20, 20), fromY, 'packet').setScale(PX).setAlpha(0.8);

    this.bg.add(p);
    this.tweens.add({
      targets: p,
      x: t.x,
      y: t.y,
      duration: Phaser.Math.Between(900, 1500),
      onComplete: () => p.destroy(),
    });
  }
}
