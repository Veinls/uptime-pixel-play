import type Phaser from 'phaser';

function canvasTexture(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) throw new Error(`Не удалось создать текстуру ${key}`);
  draw(tex.getContext());
  tex.refresh();
}

function rect(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

export function drawGameTextures(scene: Phaser.Scene): void {

  canvasTexture(scene, 'server-lb', 16, 5, (ctx) => {
    rect(ctx, '#d9822b', 0, 0, 16, 5);
    rect(ctx, '#f0a85a', 0, 0, 16, 1);
    rect(ctx, '#8f5216', 0, 4, 16, 1);
    rect(ctx, '#0f1117', 1, 1, 3, 3);
    for (let x = 6; x < 15; x += 2) rect(ctx, '#2b1a08', x, 2, 1, 2);
    rect(ctx, '#7cf0ff', 6, 1, 1, 1);
    rect(ctx, '#7cf0ff', 10, 1, 1, 1);
  });

  canvasTexture(scene, 'wall', 4, 16, (ctx) => {
    rect(ctx, '#5a3a2e', 0, 0, 4, 16);
    for (let y = 0; y < 16; y += 4) {
      rect(ctx, '#3d261d', 0, y, 4, 1);
      rect(ctx, '#3d261d', y % 8 === 0 ? 1 : 3, y + 1, 1, 3);
      rect(ctx, '#7a5040', 0, y + 1, 1, 1);
    }
  });

  canvasTexture(scene, 'locked', 16, 16, (ctx) => {
    rect(ctx, '#0d0f15', 0, 0, 16, 16);
    for (let i = 0; i < 16; i++) rect(ctx, '#171b25', i, (i * 1) % 16, 1, 1);
    for (let i = 0; i < 16; i++) rect(ctx, '#171b25', i, (i + 8) % 16, 1, 1);
  });

  canvasTexture(scene, 'bolt', 5, 7, (ctx) => {
    rect(ctx, '#ffd23f', 2, 0, 3, 1);
    rect(ctx, '#ffd23f', 1, 1, 3, 1);
    rect(ctx, '#ffd23f', 0, 2, 5, 1);
    rect(ctx, '#ffd23f', 2, 3, 2, 1);
    rect(ctx, '#ffd23f', 1, 4, 2, 1);
    rect(ctx, '#ffd23f', 1, 5, 1, 1);
    rect(ctx, '#ffd23f', 0, 6, 1, 1);
  });
}
