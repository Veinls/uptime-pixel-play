import Phaser from 'phaser';
import { FONT } from '../config';

export const UI = {
  bg: 0x0b0d12,
  panel: 0x141821,
  panelHi: 0x1a2233,
  border: 0x2b3442,
  borderHi: 0x7cf0ff,
  text: '#e6edf3',
  dim: '#7d8799',
  faint: '#4b5263',
  accent: '#7cf0ff',
  good: '#3ef07a',
  warn: '#ffd23f',
  bad: '#ff4d4d',
};

export function pxText(
  scene: Phaser.Scene,
  x: number,
  y: number,
  s: string,
  size = 8,
  color = UI.text,
): Phaser.GameObjects.Text {
  return scene.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, lineSpacing: 6 });
}

export function pxPanel(
  scene: Phaser.Scene,
  x: number,
  y: number,
  w: number,
  h: number,
  border = UI.border,
): Phaser.GameObjects.Container {
  const c = scene.add.container(0, 0);
  c.add(scene.add.rectangle(x + 4, y + 4, w, h, 0x000000, 0.5).setOrigin(0));
  c.add(scene.add.rectangle(x, y, w, h, border).setOrigin(0));
  c.add(scene.add.rectangle(x + 2, y + 2, w - 4, h - 4, UI.panel).setOrigin(0));
  return c;
}

export class PxButton {
  readonly root: Phaser.GameObjects.Container;
  private frame: Phaser.GameObjects.Rectangle;
  private fill: Phaser.GameObjects.Rectangle;
  private label: Phaser.GameObjects.Text;
  private arrow: Phaser.GameObjects.Text;
  private selected = false;
  enabled = true;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    readonly w: number,
    text: string,
    readonly onClick: () => void,
    private color = UI.text,
    readonly h = 28,
  ) {

    this.root = scene.add.container(x, y);
    this.frame = scene.add.rectangle(0, 0, w, h, UI.border);
    this.fill = scene.add.rectangle(0, 0, w - 4, h - 4, UI.panel);
    this.label = pxText(scene, 0, 1, text, 8, color).setOrigin(0.5);
    this.arrow = pxText(scene, -w / 2 + 12, 1, '>', 8, UI.accent).setOrigin(0, 0.5).setVisible(false);
    this.root.add([this.frame, this.fill, this.label, this.arrow]);
    this.frame.setInteractive({ useHandCursor: true });
    this.frame.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.leftButtonDown() && this.enabled) this.onClick();
    });
  }

  onHover(fn: () => void) {
    this.frame.on('pointerover', fn);
    return this;
  }

  setText(s: string) {
    this.label.setText(s);
    return this;
  }

  setSelected(v: boolean) {
    this.selected = v;
    this.frame.setFillStyle(v ? UI.borderHi : UI.border);
    this.fill.setFillStyle(v ? UI.panelHi : UI.panel);
    this.label.setColor(v ? UI.accent : this.color);
    this.arrow.setVisible(v);
    return this;
  }

  get isSelected() {
    return this.selected;
  }

  setVisible(v: boolean) {
    this.root.setVisible(v);
    if (v) this.frame.setInteractive({ useHandCursor: true });
    else this.frame.disableInteractive();
    return this;
  }

  get visible() {
    return this.root.visible;
  }

  destroy() {
    this.root.destroy();
  }
}

export class ButtonList {
  index = 0;
  active = true;

  constructor(
    readonly buttons: PxButton[],
    private horizontal = false,
  ) {
    buttons.forEach((b, i) =>
      b.onHover(() => {
        if (this.active) this.select(i);
      }),
    );
    this.select(0);
  }

  private visibleIdx() {
    return this.buttons.map((b, i) => (b.visible && b.enabled ? i : -1)).filter((i) => i >= 0);
  }

  select(i: number) {
    this.index = i;
    this.buttons.forEach((b, j) => b.setSelected(j === i));
  }

  fix() {
    const vis = this.visibleIdx();
    if (vis.length && !vis.includes(this.index)) this.select(vis[0]);
    else this.select(this.index);
  }

  move(dir: number) {
    const vis = this.visibleIdx();
    if (!vis.length) return;
    const pos = Math.max(0, vis.indexOf(this.index));
    this.select(vis[(pos + dir + vis.length) % vis.length]);
  }

  activate() {
    const b = this.buttons[this.index];
    if (b && b.visible && b.enabled) b.onClick();
  }

  bindKeys(scene: Phaser.Scene) {
    const kb = scene.input.keyboard;
    if (!kb) return () => {};
    const prev = this.horizontal ? ['LEFT', 'A'] : ['UP', 'W'];
    const next = this.horizontal ? ['RIGHT', 'D'] : ['DOWN', 'S'];
    const handler = (e: KeyboardEvent) => {
      if (!this.active) return;
      const code = e.key.toUpperCase();
      const name =
        code === 'ARROWUP' ? 'UP' : code === 'ARROWDOWN' ? 'DOWN' : code === 'ARROWLEFT' ? 'LEFT' : code === 'ARROWRIGHT' ? 'RIGHT' : code;
      if (prev.includes(name)) this.move(-1);
      else if (next.includes(name)) this.move(1);
      else if (name === 'ENTER' || name === ' ') this.activate();
    };
    kb.on('keydown', handler);
    const off = () => kb.off('keydown', handler);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, off);
    return off;
  }
}

export function pxShade(scene: Phaser.Scene, w: number, h: number, alpha = 0.7) {
  return scene.add.rectangle(0, 0, w, h, 0x000000, alpha).setOrigin(0).setInteractive();
}
