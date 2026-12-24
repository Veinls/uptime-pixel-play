import Phaser from 'phaser';
import '@fontsource/press-start-2p/latin-400.css';
import '@fontsource/press-start-2p/cyrillic-400.css';
import '@fontsource/press-start-2p/greek-400.css';
import './style.css';
import { GAME_H, GAME_W } from './config';
import { BootScene } from './scenes/BootScene';
import { GameScene } from './scenes/GameScene';
import { LeaderboardScene } from './scenes/LeaderboardScene';
import { MenuScene } from './scenes/MenuScene';
import { ResultsScene } from './scenes/ResultsScene';

async function start() {

  try {
    await Promise.all([
      document.fonts.load('8px "Press Start 2P"', 'ABC'),
      document.fonts.load('8px "Press Start 2P"', 'АБВ'),
    ]);
  } catch {
    // Не страшно: будет моноширинный запасной шрифт.
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'app',
    width: GAME_W,
    height: GAME_H,
    backgroundColor: '#14161d',
    pixelArt: true,
    roundPixels: true,
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
    },

    scene: [BootScene, MenuScene, GameScene, ResultsScene, LeaderboardScene],
  });

  if (import.meta.env.DEV) {
    (window as unknown as { __game: Phaser.Game }).__game = game;
  }
}

start();
