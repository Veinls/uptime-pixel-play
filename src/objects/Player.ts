import Phaser from 'phaser';
import { BALANCE, PX } from '../config';

export class Player {
  readonly sprite: Phaser.GameObjects.Image;
  private keys: Record<string, Phaser.Input.Keyboard.Key>;
  private animT = 0;
  private moving = false;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    private canStand: (x: number, y: number) => boolean,
  ) {
    this.sprite = scene.add.image(x, y, 'tech-idle').setOrigin(0.5, 1).setScale(PX);
    const kb = scene.input.keyboard!;
    this.keys = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT') as Record<string, Phaser.Input.Keyboard.Key>;
  }

  get x() {
    return this.sprite.x;
  }

  get y() {
    return this.sprite.y;
  }

  update(realDt: number, frozen: boolean) {
    this.animT += realDt;

    this.moving = false;
    if (!frozen) {
      const k = this.keys;
      let dx = (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0);
      let dy = (k.S.isDown || k.DOWN.isDown ? 1 : 0) - (k.W.isDown || k.UP.isDown ? 1 : 0);
      if (dx || dy) {
        const len = Math.hypot(dx, dy);
        dx /= len;
        dy /= len;
        const step = BALANCE.playerSpeed * realDt;

        const nx = this.sprite.x + dx * step;
        if (this.canStand(nx, this.sprite.y)) this.sprite.x = nx;
        const ny = this.sprite.y + dy * step;
        if (this.canStand(this.sprite.x, ny)) this.sprite.y = ny;
        if (dx !== 0) this.sprite.setFlipX(dx < 0);
        this.moving = true;
      }
    }

    this.draw();
  }

  private draw() {
    let tex = 'tech-idle';
    let bob = 0;
    if (this.moving) {
      const f = Math.floor(this.animT * 8) % 2;
      tex = f === 0 ? 'tech-walk' : 'tech-idle';
      bob = f === 0 ? -PX : 0;
    }
    this.sprite.setTexture(tex);
    this.sprite.setDisplayOrigin(this.sprite.width / 2, this.sprite.height - bob / PX);

    this.sprite.setDepth(2 + this.sprite.y / 1000 + 0.0005);
  }
}
