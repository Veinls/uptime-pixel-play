import Phaser from 'phaser';
import { FONT, GAME_H, GAME_W } from '../config';
import { drawGameTextures } from '../gfx/gameTextures';
import * as api from '../net/api';

type Ctx = CanvasRenderingContext2D;

function canvasTexture(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: Ctx) => void) {
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) throw new Error(`Не удалось создать текстуру ${key}`);
  const ctx = tex.getContext();
  draw(ctx);
  tex.refresh();
}

function mapTexture(scene: Phaser.Scene, key: string, rows: string[], palette: Record<string, string>) {
  const w = Math.max(...rows.map((r) => r.length));
  canvasTexture(scene, key, w, rows.length, (ctx) => {
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const c = palette[row[x]];
        if (!c) continue;
        ctx.fillStyle = c;
        ctx.fillRect(x, y, 1, 1);
      }
    });
  });
}

function rect(ctx: Ctx, color: string, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

export const RACK_W = 20;
export const RACK_H = 46;
export const SLOT_Y0 = 4;
export const SLOT_STEP = 6;
export const SERVER_W = 16;
export const SERVER_H = 5;
export const COOLER_W = 20;
export const COOLER_H = 24;
export const DESK_W = 32;
export const DESK_H = 22;

const STEP_MS = 45;

const MIN_LOAD_MS = 700;

const SESSION_WAIT_MS = 1500;
const BAR_W = 360;
const BAR_H = 18;

export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  create() {
    this.drawLoader();

    const session = api.checkSession();

    const steps = this.textureSteps();
    steps.push(() => drawGameTextures(this));
    const started = performance.now();
    let i = 0;

    const tick = () => {
      if (i < steps.length) {
        steps[i++]();
        this.setProgress(i / steps.length);
        this.time.delayedCall(STEP_MS, tick);
        return;
      }
      this.setStatus('проверяем сессию...');

      const timeout = new Promise((r) => setTimeout(r, SESSION_WAIT_MS));
      void Promise.race([session, timeout]).then(() => {
        const left = Math.max(0, MIN_LOAD_MS - (performance.now() - started));
        this.time.delayedCall(left, () => this.scene.start('menu'));
      });
    };
    tick();
  }

  // ---------- Экран загрузки ----------

  private bar!: Phaser.GameObjects.Rectangle;
  private pctText!: Phaser.GameObjects.Text;
  private status!: Phaser.GameObjects.Text;

  private drawLoader() {
    const cx = GAME_W / 2;
    const cy = GAME_H / 2;
    this.add.rectangle(0, 0, GAME_W, GAME_H, 0x0b0d12).setOrigin(0);
    this.add.text(cx, cy - 70, 'UPTIME PIXEL PLAY', { fontFamily: FONT, fontSize: '16px', color: '#7cf0ff' }).setOrigin(0.5);
    this.add
      .text(cx, cy - 42, 'симулятор дата-центра', { fontFamily: FONT, fontSize: '8px', color: '#7d8799' })
      .setOrigin(0.5);

    const x = cx - BAR_W / 2;
    const y = cy;
    this.add.rectangle(x - 4, y - 4, BAR_W + 8, BAR_H + 8, 0x2b3442).setOrigin(0);
    this.add.rectangle(x - 2, y - 2, BAR_W + 4, BAR_H + 4, 0x0b0d12).setOrigin(0);
    this.bar = this.add.rectangle(x, y, 0, BAR_H, 0x3ef07a).setOrigin(0);

    for (let sx = x + 12; sx < x + BAR_W; sx += 12) this.add.rectangle(sx, y, 3, BAR_H, 0x0b0d12).setOrigin(0);
    this.pctText = this.add
      .text(cx, y + BAR_H + 22, '0%', { fontFamily: FONT, fontSize: '8px', color: '#e6edf3' })
      .setOrigin(0.5);
    this.status = this.add
      .text(cx, y + BAR_H + 44, 'рисуем серверы...', { fontFamily: FONT, fontSize: '8px', color: '#4b5263' })
      .setOrigin(0.5);
  }

  private setProgress(p: number) {

    this.bar.setSize(Math.round((BAR_W * p) / 3) * 3, BAR_H);
    this.pctText.setText(`${Math.round(p * 100)}%`);
  }

  private setStatus(s: string) {
    this.status.setText(s);
  }

  // ---------- Текстуры ----------

  private textureSteps(): Array<() => void> {
    return [
      () => {

        canvasTexture(this, 'floor', 16, 16, (ctx) => {
          rect(ctx, '#2e3340', 0, 0, 16, 16);
          rect(ctx, '#272b36', 0, 0, 16, 1);
          rect(ctx, '#272b36', 0, 0, 1, 16);
          rect(ctx, '#353b4a', 1, 1, 15, 1);
          rect(ctx, '#353b4a', 1, 1, 1, 15);
          for (const [x, y] of [[4, 5], [11, 9], [7, 12], [13, 3]]) rect(ctx, '#323746', x, y, 1, 1);
        });

      },
      () => {

        canvasTexture(this, 'rack', RACK_W, RACK_H, (ctx) => {
          rect(ctx, '#1b1e26', 0, 0, RACK_W, RACK_H);
          rect(ctx, '#4b5263', 0, 0, RACK_W, 2);
          rect(ctx, '#3a404e', 0, 0, 1, RACK_H);
          rect(ctx, '#3a404e', RACK_W - 1, 0, 1, RACK_H);
          rect(ctx, '#11131a', 2, 2, RACK_W - 4, RACK_H - 4);

          for (let y = 3; y < RACK_H - 3; y += 2) {
            rect(ctx, '#2a2f3b', 1, y, 1, 1);
            rect(ctx, '#2a2f3b', RACK_W - 2, y, 1, 1);
          }

          rect(ctx, '#0c0d12', 1, RACK_H - 2, 3, 2);
          rect(ctx, '#0c0d12', RACK_W - 4, RACK_H - 2, 3, 2);
        });

      },
      () => {

        canvasTexture(this, 'rack-ghost', RACK_W, RACK_H, (ctx) => {
          for (let i = 0; i < RACK_W; i += 2) {
            rect(ctx, '#4b5263', i, 0, 1, 1);
            rect(ctx, '#4b5263', i, RACK_H - 1, 1, 1);
          }
          for (let i = 0; i < RACK_H; i += 2) {
            rect(ctx, '#4b5263', 0, i, 1, 1);
            rect(ctx, '#4b5263', RACK_W - 1, i, 1, 1);
          }
        });

      },
      () => {

        const server = (key: string, body: string, light: string, dark: string, accent: string) =>
          canvasTexture(this, key, SERVER_W, SERVER_H, (ctx) => {
            rect(ctx, body, 0, 0, SERVER_W, SERVER_H);
            rect(ctx, light, 0, 0, SERVER_W, 1);
            rect(ctx, dark, 0, SERVER_H - 1, SERVER_W, 1);
            rect(ctx, '#0f1117', 1, 1, 3, 3);
            for (let x = 6; x < 14; x += 2) rect(ctx, dark, x, 2, 1, 2);
            rect(ctx, accent, 14, 1, 1, 3);
          });
        server('server-basic', '#8a93a6', '#b7c0d1', '#5a6273', '#6c7486');
        server('server-pro', '#4f6fd0', '#8ea8f0', '#2f448a', '#ffd23f');

      },
      () => {

        for (const [key, color] of [
          ['slot-hover', '#7cf0ff'],
          ['slot-pending', '#ffd23f'],
          ['slot-remove', '#ff4d4d'],
        ]) {
          canvasTexture(this, key, SERVER_W, SERVER_H, (ctx) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, SERVER_W - 1, SERVER_H - 1);
          });
        }

      },
      () => {

        for (const [key, color] of [
          ['led-green', '#3ef07a'],
          ['led-yellow', '#ffd23f'],
          ['led-red', '#ff4d4d'],
          ['led-off', '#1d2a22'],
        ]) {
          canvasTexture(this, key, 1, 1, (ctx) => rect(ctx, color, 0, 0, 1, 1));
        }

      },
      () => {

        canvasTexture(this, 'packet', 2, 2, (ctx) => rect(ctx, '#7cf0ff', 0, 0, 2, 2));
        canvasTexture(this, 'packet-bad', 2, 2, (ctx) => rect(ctx, '#ff4d4d', 0, 0, 2, 2));

      },
      () => {

        mapTexture(
          this,
          'cloud',
          [
            '.........aaaa...........',
            '.......aabbbbaa.........',
            '......abbbbbbbba..aaa...',
            '....aaabbbbbbbbbaabbbaa.',
            '...abbbbbbbbbbbbbbbbbbba',
            '..abbbbbbbbbbbbbbbbbbbba',
            '.abbbbbbbbbbbbbbbbbbbbba',
            'abbbbbbbbbbbbbbbbbbbbbba',
            'abbbbbbbbbbbbbbbbbbbbbba',
            'abccccccccccccccccccccba',
            '.aaaaaaaaaaaaaaaaaaaaaa.',
          ],
          { a: '#3b5a8c', b: '#cfe3ff', c: '#9fbbe6' },
        );

      },
      () => {

        const techPalette = {
          h: '#4a2f1d', // волосы
          s: '#f1c49b', // кожа
          e: '#1a1d24', // глаза
          c: '#2fb58f', // худи
          d: '#1f7f63', // тень худи
          w: '#e6edf3', // бейдж
          p: '#2c3e66', // штаны
          b: '#14161d', // ботинки
        };
        const head = [
          '...hhhh...',
          '..hhhhhh..',
          '..hssssh..',
          '..sesses..',
          '..ssssss..',
          '...ssss...',
        ];
        const body = [
          '..cccccc..',
          '.ccwccccc.',
          '.sccccccs.',
          '.sdddddds.',
        ];
        const bodyWork = [
          's.cccccc.s',
          'scwcccccs.',
          '.cccccccc.',
          '.dddddddd.',
        ];
        const legsStand = ['..pppppp..', '..pp..pp..', '..pp..pp..', '..bb..bb..'];
        const legsStep = ['..pppppp..', '.pp...pp..', '.pp....pp.', '.bb....bb.'];
        mapTexture(this, 'tech-idle', [...head, ...body, ...legsStand], techPalette);
        mapTexture(this, 'tech-walk', [...head, ...body, ...legsStep], techPalette);
        mapTexture(this, 'tech-work', [...head, ...bodyWork, ...legsStand], techPalette);
        canvasTexture(this, 'spark', 1, 1, (ctx) => rect(ctx, '#fff3a0', 0, 0, 1, 1));

      },
      () => {

        for (const frame of [0, 1]) {
          canvasTexture(this, `cooler-${frame}`, COOLER_W, COOLER_H, (ctx) => {
            rect(ctx, '#5f6b7d', 0, 0, COOLER_W, COOLER_H);
            rect(ctx, '#d9e2ec', 1, 1, COOLER_W - 2, COOLER_H - 2);
            rect(ctx, '#ffffff', 1, 1, COOLER_W - 2, 1);
            for (let y = 3; y < 7; y += 2) rect(ctx, '#8994a6', 3, y, COOLER_W - 6, 1);

            const cx = 10;
            const cy = 14;
            for (let y = -6; y <= 6; y++) {
              for (let x = -6; x <= 6; x++) {
                const d = Math.hypot(x, y);
                if (d <= 6.3) rect(ctx, d > 5.2 ? '#5f6b7d' : '#2b3442', cx + x, cy + y, 1, 1);
              }
            }
            const blade = '#9fd8ff';
            if (frame === 0) {
              rect(ctx, blade, cx - 4, cy, 9, 1);
              rect(ctx, blade, cx, cy - 4, 1, 9);
            } else {
              for (let i = -3; i <= 3; i++) {
                rect(ctx, blade, cx + i, cy + i, 1, 1);
                rect(ctx, blade, cx + i, cy - i, 1, 1);
              }
            }
            rect(ctx, '#d9e2ec', cx, cy, 1, 1);
            rect(ctx, '#0f1117', 15, 21, 3, 2);

            rect(ctx, '#2b3442', 2, COOLER_H - 1, 3, 1);
            rect(ctx, '#2b3442', COOLER_W - 5, COOLER_H - 1, 3, 1);
          });
        }
        canvasTexture(this, 'cold', 1, 1, (ctx) => rect(ctx, '#9fd8ff', 0, 0, 1, 1));
        canvasTexture(this, 'smoke', 2, 2, (ctx) => rect(ctx, '#9aa0aa', 0, 0, 2, 2));
        canvasTexture(this, 'smoke-dark', 2, 2, (ctx) => rect(ctx, '#4a4f58', 0, 0, 2, 2));

      },
      () => {

        canvasTexture(this, 'desk', DESK_W, DESK_H, (ctx) => {
          rect(ctx, '#a8713a', 0, 8, DESK_W, 2);
          rect(ctx, '#8b5a2b', 0, 10, DESK_W, 2);
          rect(ctx, '#6e4522', 1, 12, DESK_W - 2, 5);
          rect(ctx, '#5a381b', 3, 14, 8, 1);
          rect(ctx, '#c9a26b', 6, 13, 2, 1);
          rect(ctx, '#4a2e17', 1, 17, 3, 5);
          rect(ctx, '#4a2e17', DESK_W - 4, 17, 3, 5);

          rect(ctx, '#e6edf3', 24, 5, 3, 3);
          rect(ctx, '#e6edf3', 27, 6, 1, 1);
          rect(ctx, '#5a381b', 24, 5, 3, 1);
        });
      },
      () => {

        const laptop = (key: string, screen: string, mail: boolean) =>
          canvasTexture(this, key, 12, 10, (ctx) => {
            rect(ctx, '#2b3442', 1, 0, 10, 7);
            rect(ctx, screen, 2, 1, 8, 5);
            if (mail) {
              rect(ctx, '#ffffff', 3, 2, 6, 3);
              rect(ctx, '#2b3442', 4, 3, 1, 1);
              rect(ctx, '#2b3442', 7, 3, 1, 1);
              rect(ctx, '#2b3442', 5, 4, 2, 1);
            } else {
              rect(ctx, '#7cf0ff', 3, 2, 4, 1);
              rect(ctx, '#7cf0ff', 3, 4, 5, 1);
            }
            rect(ctx, '#9aa3b2', 0, 7, 12, 2);
            rect(ctx, '#5f6b7d', 0, 9, 12, 1);
          });
        laptop('laptop', '#1f3f7a', false);
        laptop('laptop-mail', '#d9a21b', true);
      },
      () => {

        mapTexture(
          this,
          'envelope',
          ['aaaaaaaaa', 'abbbbbbba', 'acbbbbbca', 'abcbbbcba', 'abbcbcbba', 'abbbcbbba', 'aaaaaaaaa'],
          { a: '#14161d', b: '#ffffff', c: '#9aa3b2' },
        );
      },
    ];
  }
}
