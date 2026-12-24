import Phaser from 'phaser';
import { GAME_H, GAME_W } from '../config';
import * as api from '../net/api';
import { ButtonList, PxButton, UI, pxPanel, pxText } from '../ui/pixel';

const LIMIT = 20;
const PX0 = 70;
const PY0 = 76;
const PW = GAME_W - PX0 * 2;
const PH = 390;
const ROW_H = 16;

const COLS = {
  rank: { title: 'МЕСТО', x: 20, right: false },
  name: { title: 'ИГРОК', x: 100, right: false },
  score: { title: 'ОЧКИ', x: 470, right: true },
  days: { title: 'ДНИ', x: 550, right: true },
  uptime: { title: 'АПТАЙМ', x: 670, right: true },
  ok: { title: 'КОНТРАКТЫ', x: 800, right: true },
};

export class LeaderboardScene extends Phaser.Scene {
  private body!: Phaser.GameObjects.Container;
  private meText!: Phaser.GameObjects.Text;
  private list!: ButtonList;
  private btnRetry!: PxButton;

  private req = 0;

  constructor() {
    super('leaderboard');
  }

  create() {
    this.add.rectangle(0, 0, GAME_W, GAME_H, UI.bg).setOrigin(0);
    pxText(this, GAME_W / 2, 36, 'ТАБЛИЦА ЛИДЕРОВ', 16, UI.accent).setOrigin(0.5);

    pxPanel(this, PX0, PY0, PW, PH);

    for (const c of Object.values(COLS)) {
      pxText(this, PX0 + c.x, PY0 + 16, c.title, 8, UI.faint).setOrigin(c.right ? 1 : 0, 0);
    }
    this.add.rectangle(PX0 + 12, PY0 + 34, PW - 24, 2, UI.border).setOrigin(0);
    this.body = this.add.container(0, 0);

    this.meText = pxText(this, PX0, GAME_H - 46, '', 8, UI.text).setOrigin(0, 0.5);

    const back = new PxButton(this, GAME_W - PX0 - 90, GAME_H - 46, 180, 'В меню', () => this.scene.start('menu'));
    this.btnRetry = new PxButton(this, GAME_W - PX0 - 290, GAME_H - 46, 180, 'Обновить', () => this.fetchTable());
    this.list = new ButtonList([back, this.btnRetry], true);
    this.list.bindKeys(this);
    this.input.keyboard?.on('keydown-ESC', () => this.scene.start('menu'));

    this.fetchTable();
  }

  private clearBody() {
    this.body.removeAll(true);
  }

  private center(s: string, color: string) {
    this.body.add(
      pxText(this, GAME_W / 2, PY0 + PH / 2, s, 8, color).setOrigin(0.5).setAlign('center'),
    );
  }

  private fetchTable() {
    const id = ++this.req;
    this.clearBody();
    this.center('Загрузка...', UI.dim);
    this.meText.setText('');

    void api
      .leaderboard(LIMIT)
      .then((entries) => {
        if (id !== this.req || !this.sys.isActive()) return;
        this.renderTable(entries);
      })
      .catch((e) => {
        if (id !== this.req || !this.sys.isActive()) return;
        const err = api.toApiError(e);
        this.clearBody();
        this.center(
          err.offline ? `${err.message}.\n\nИграть можно и без него,\nрекорды появятся, когда он оживёт.` : err.message,
          err.offline ? UI.warn : UI.bad,
        );
      });

    if (api.currentUser()) {
      void api
        .myRank()
        .then((r) => {
          if (id !== this.req || !this.sys.isActive()) return;
          if (r.rank) this.meText.setText(`Твоё место: ${r.rank}   Лучший счёт: ${r.best?.score ?? 0}`).setColor(UI.good);
          else this.meText.setText('Ты ещё не в таблице: сыграй и отправь результат').setColor(UI.dim);
        })
        .catch(() => {
          // Ошибку уже покажет основная таблица.
        });
    } else {
      this.meText.setText('Войди в меню, чтобы попасть в таблицу').setColor(UI.dim);
    }
  }

  private renderTable(entries: api.LeaderboardEntry[]) {
    this.clearBody();
    if (!entries.length) {
      this.center('Пока пусто.\n\nСтань первым!', UI.dim);
      return;
    }
    const me = api.currentUser()?.username;
    entries.slice(0, LIMIT).forEach((e, i) => {
      const y = PY0 + 46 + i * ROW_H;
      const mine = e.username === me;
      if (mine) {
        this.body.add(this.add.rectangle(PX0 + 8, y - 4, PW - 16, ROW_H, UI.panelHi).setOrigin(0));
        this.body.add(this.add.rectangle(PX0 + 8, y - 4, 3, ROW_H, UI.borderHi).setOrigin(0));
      }

      const medal = ['#ffd23f', '#c9d1dc', '#d08a4a'][e.rank - 1];
      const base = mine ? UI.accent : UI.text;
      const name = e.username.length > 20 ? e.username.slice(0, 19) + '…' : e.username;
      const cell = (col: keyof typeof COLS, s: string, color = base) => {
        const c = COLS[col];
        this.body.add(pxText(this, PX0 + c.x, y, s, 8, color).setOrigin(c.right ? 1 : 0, 0));
      };
      cell('rank', `${e.rank}`, medal ?? UI.dim);
      cell('name', name + (e.bankrupt ? ' x' : ''), base);
      cell('score', `${Math.round(e.score)}`, mine ? UI.accent : UI.good);
      cell('days', `${e.days}`);
      cell('uptime', `${(e.uptime * 100).toFixed(2)}%`);
      cell('ok', `${e.completedOk}`);
    });
    if (entries.some((e) => e.bankrupt)) {
      this.body.add(
        pxText(this, PX0 + PW - 12, PY0 + PH - 16, 'x - забег закончился банкротством', 8, UI.faint).setOrigin(1, 0),
      );
    }
  }
}
