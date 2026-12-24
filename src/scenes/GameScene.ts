import Phaser from 'phaser';
import { BALANCE, FONT, GAME_W, MODES, PX, SERVER_TYPES, type ServerTypeId } from '../config';
import { Player } from '../objects/Player';
import { Simulation } from '../sim/Simulation';
import { RACK_H, RACK_W, SERVER_H, SERVER_W, SLOT_STEP, SLOT_Y0 } from './BootScene';

// Временная сцена показывает только управление инфраструктурой.
export class GameScene extends Phaser.Scene {
  private sim = new Simulation({ rack: { x: 285, y: 270 }, cooler: { x: 375, y: 270 } });
  private player!: Player;
  private room!: Phaser.GameObjects.Container;
  private status!: Phaser.GameObjects.Text;
  private message!: Phaser.GameObjects.Text;
  private selection: ServerTypeId = 'basic';
  private speed = 1;
  private redraw = 0;
  constructor() { super('game'); }

  create(): void {
    this.cameras.main.setBackgroundColor('#0d0f15');
    for (let x = 200; x < GAME_W; x += 16 * PX) {
      for (let y = 55; y < 455; y += 16 * PX) this.add.image(x, y, 'floor').setOrigin(0).setScale(PX);
    }
    this.room = this.add.container(0, 0).setDepth(2);
    this.player = new Player(this, 460, 350, (x, y) => x >= 210 && x <= GAME_W - 15 && y >= 90 && y <= 450);
    this.add.text(14, 14, 'УПРАВЛЕНИЕ ИНФРАСТРУКТУРОЙ', { fontFamily: FONT, fontSize: '10px', color: '#7cf0ff' });
    this.status = this.add.text(14, 50, '', { fontFamily: FONT, fontSize: '8px', color: '#e6edf3', lineSpacing: 8 });
    this.message = this.add.text(14, 370, '', { fontFamily: FONT, fontSize: '8px', color: '#ffd23f', wordWrap: { width: 180 } });
    this.add.text(14, 310, 'WASD — движение\nКлик по слоту — монтаж\nПКМ — демонтаж\nПробел — пауза', { fontFamily: FONT, fontSize: '8px', color: '#7d8799', lineSpacing: 8 });
    const buttons: [string, () => void][] = [
      ['1 Basic', () => { this.selection = 'basic'; }], ['2 Pro', () => { this.selection = 'pro'; }], ['3 Балансир', () => { this.selection = 'lb'; }],
      ['Стойка', () => this.orderRack()], ['Охлаждение', () => this.orderCooler()], ['Питание', () => this.report(this.sim.orderSupply())],
      ['Пауза/пуск', () => { this.speed = this.speed ? 0 : 1; }],
    ];
    buttons.forEach(([label, action], i) => {
      this.add.text(210 + (i % 4) * 175, 468 + Math.floor(i / 4) * 30, label, { fontFamily: FONT, fontSize: '9px', color: '#7cf0ff', backgroundColor: '#222a36', padding: { x: 5, y: 5 } })
        .setInteractive({ useHandCursor: true }).on('pointerdown', action);
    });
    this.input.mouse?.disableContextMenu();
    const keyboard = this.input.keyboard!;
    keyboard.on('keydown-ONE', () => { this.selection = 'basic'; });
    keyboard.on('keydown-TWO', () => { this.selection = 'pro'; });
    keyboard.on('keydown-THREE', () => { this.selection = 'lb'; });
    keyboard.on('keydown-SPACE', () => { this.speed = this.speed ? 0 : 1; });
    this.renderRoom();
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs, 100) / 1000;
    this.sim.step(dt * this.speed);
    this.player.update(dt, false);
    for (const event of this.sim.drainEvents()) if (event.text) this.message.setText(event.text);
    this.redraw += dt;
    if (this.redraw >= 0.25) { this.redraw = 0; this.renderRoom(); }
    const pool = this.sim.pools[0];
    this.status.setText(`Деньги: $${this.sim.money}\nВыбор: ${SERVER_TYPES[this.selection].name}\nПитание: ${this.sim.supply} кВт\nПулов: ${this.sim.pools.length}\nРежим A: ${pool ? MODES[pool.mode].name : 'нет'}\nНагрев A: ${pool?.heat ?? 0}/${BALANCE.maxHeat}\nРабот в очереди: ${this.sim.jobs.length}\nСкорость: ${this.speed}x`);
  }

  private report(error: string | null): void { this.message.setText(error ? `Действие недоступно: ${error}` : 'Работа добавлена в очередь'); }
  private closeTo(x: number, y: number): boolean { return Math.hypot(this.player.x - x, this.player.y - y) < 110; }
  private orderRack(): void {
    const p = { x: Math.round(this.player.x / 12) * 12, y: Math.round(this.player.y / 12) * 12 };
    if (this.sim.racks.some((r) => Math.hypot(r.pos.x - p.x, r.pos.y - p.y) < 70)) { this.message.setText('Слишком близко к стойке'); return; }
    this.report(this.sim.orderRack(p));
  }
  private orderCooler(): void {
    const p = { x: Math.round(this.player.x / 12) * 12, y: Math.round(this.player.y / 12) * 12 };
    this.report(this.sim.orderCooler(p));
  }

  private renderRoom(): void {
    this.room.removeAll(true);
    this.sim.racks.forEach((rack, ri) => {
      const x = rack.pos.x - RACK_W * PX / 2;
      const y = rack.pos.y - RACK_H * PX;
      const rackImage = this.add.image(x, y, 'rack').setOrigin(0).setScale(PX).setAlpha(rack.online ? 1 : 0.45).setInteractive();
      rackImage.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        if (!pointer.rightButtonDown()) return;
        if (!this.closeTo(rack.pos.x, rack.pos.y)) { this.message.setText('Подойди к стойке'); return; }
        this.report(this.sim.orderRemoveRack(rack.id));
      });
      this.room.add(rackImage);
      const pool = this.sim.rackPool(ri);
      this.room.add(this.add.text(rack.pos.x, y - 16, pool ? `ПУЛ ${pool.name}` : 'нет пула', { fontFamily: FONT, fontSize: '8px', color: pool?.name === 'B' ? '#ffb366' : '#7cf0ff' }).setOrigin(0.5));
      rack.slots.forEach((server, si) => {
        const sx = x + 2 * PX, sy = y + (SLOT_Y0 + si * SLOT_STEP) * PX;
        if (server) this.room.add(this.add.image(sx, sy, `server-${server.type}`).setOrigin(0).setScale(PX).setAlpha(server.online ? 1 : 0.4));
        const zone = this.add.zone(sx, sy, SERVER_W * PX, SERVER_H * PX).setOrigin(0).setInteractive({ useHandCursor: true });
        zone.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
          if (!this.closeTo(rack.pos.x, rack.pos.y)) { this.message.setText('Подойди к стойке'); return; }
          if (!server) this.report(this.sim.orderServer(this.selection, ri, si));
          else if (pointer.rightButtonDown()) this.report(this.sim.orderRemove(server.id));
          else this.report(this.sim.orderRepair(server.id));
          this.renderRoom();
        });
        this.room.add(zone);
        if (server) {
          const job = this.sim.jobFor(server.id);
          if (job?.started && job.startedTick !== undefined) {
            const progress = Math.min(1, (this.sim.ticks - job.startedTick) / (BALANCE.installSeconds * 10));
            this.room.add(this.add.rectangle(sx, sy - 3, SERVER_W * PX * progress, 3, 0x3ef07a).setOrigin(0));
          }
        }
      });
    });
    this.sim.coolers.forEach((cooler) => {
      const img = this.add.image(cooler.pos.x, cooler.pos.y, 'cooler-0').setOrigin(0.5, 1).setScale(PX).setAlpha(cooler.online ? 1 : 0.4).setInteractive();
      img.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        if (!pointer.rightButtonDown()) return;
        if (!this.closeTo(cooler.pos.x, cooler.pos.y)) { this.message.setText('Подойди к кондиционеру'); return; }
        this.report(this.sim.orderRemoveCooler(cooler.id));
      });
      this.room.add(img);
    });
  }
}
