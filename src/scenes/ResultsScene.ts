import Phaser from 'phaser';
import { GAME_H, GAME_W } from '../config';
import { clearSave } from '../game/save';
import type { GameStartData, RunResult } from '../game/types';
import * as api from '../net/api';
import { openAuth } from '../ui/AuthOverlay';
import { ButtonList, PxButton, UI, pxPanel, pxText } from '../ui/pixel';

const sent = new WeakMap<RunResult, api.SubmitResponse>();

const EMPTY: RunResult = {
  score: 0,
  days: 0,
  uptime: 0,
  completedOk: 0,
  completedBad: 0,
  peakRps: 0,
  netWorth: 0,
  goalsDone: 0,
  bankrupt: true,
};

const money = (v: number) => `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString('ru-RU')}`;

export class ResultsScene extends Phaser.Scene {
  private result: RunResult = EMPTY;
  private status!: Phaser.GameObjects.Text;
  private status2!: Phaser.GameObjects.Text;
  private action!: PxButton;
  private list!: ButtonList;
  private sending = false;

  constructor() {
    super('results');
  }

  init(data: RunResult | undefined) {

    this.result = data && typeof data.score === 'number' ? data : EMPTY;
    this.sending = false;

    clearSave();
  }

  create() {
    const r = this.result;
    const cx = GAME_W / 2;
    this.add.rectangle(0, 0, GAME_W, GAME_H, UI.bg).setOrigin(0);

    const head = r.bankrupt ? 'БАНКРОТ' : r.victory ? 'ПОБЕДА' : 'ФИНАЛ НЕ ВЫПОЛНЕН';
    const headColor = r.bankrupt ? UI.bad : r.victory ? UI.good : UI.warn;
    pxText(this, cx + 3, 51, head, 16, '#000000').setOrigin(0.5).setScale(2);
    pxText(this, cx, 48, head, 16, headColor).setOrigin(0.5).setScale(2);

    pxText(this, cx, 88, 'ОЧКИ', 8, UI.dim).setOrigin(0.5);
    const scoreText = pxText(this, cx, 122, '0', 16, UI.warn).setOrigin(0.5).setScale(2);

    const counter = { v: 0 };
    this.tweens.add({
      targets: counter,
      v: r.score,
      duration: 900,
      ease: 'Cubic.out',
      onUpdate: () => scoreText.setText(`${Math.round(counter.v)}`),
      onComplete: () => scoreText.setText(`${Math.round(r.score)}`),
    });

    const pw = 520;
    const px = cx - pw / 2;
    const py = 156;
    const lines: Array<[string, string, string?]> = [
      ['Дни', `${r.days}`],
      ['Обработано запросов за игру', `${(r.uptime * 100).toFixed(1)}%`, r.uptime >= 0.99 ? UI.good : r.uptime >= 0.95 ? UI.warn : UI.bad],
      ['Продления контрактов / потеряно клиентов', `${r.completedOk} / ${r.completedBad}`],
      ['Максимум обработано за интервал', `${r.peakRps}`],
      ['Стоимость компании', money(r.netWorth), r.netWorth < 0 ? UI.bad : UI.text],
      ['Финальный контракт', r.victory ? 'выполнен и продлён' : 'не выполнен', r.victory ? UI.good : UI.dim],
    ];
    const lh = 24;
    pxPanel(this, px, py, pw, lines.length * lh + 24);
    lines.forEach(([k, v, color], i) => {
      const y = py + 16 + i * lh;
      pxText(this, px + 20, y, k, 8, UI.dim);
      pxText(this, px + pw - 20, y, v, 8, color ?? UI.text).setOrigin(1, 0);
    });

    const sy = py + lines.length * lh + 48;
    this.status = pxText(this, cx, sy, '', 8, UI.dim).setOrigin(0.5);
    this.status2 = pxText(this, cx, sy + 18, '', 8, UI.warn).setOrigin(0.5);
    this.action = new PxButton(this, cx, sy + 50, 400, '', () => this.onAction(), UI.accent);

    const by = GAME_H - 36;
    const bw = 220;
    const again = new PxButton(this, cx - bw - 16, by, bw, 'Новая игра', () => {
      const data: GameStartData = { mode: 'new' };
      this.scene.start('game', data);
    }, UI.good);
    const top = new PxButton(this, cx, by, bw, 'Таблица лидеров', () => this.scene.start('leaderboard'));
    const menu = new PxButton(this, cx + bw + 16, by, bw, 'В меню', () => this.scene.start('menu'));
    this.list = new ButtonList([this.action, again, top, menu]);

    this.list.bindKeys(this);
    const kb = this.input.keyboard;
    kb?.on('keydown-LEFT', () => this.list.active && this.list.move(-1));
    kb?.on('keydown-RIGHT', () => this.list.active && this.list.move(1));
    kb?.on('keydown-ESC', () => this.list.active && this.scene.start('menu'));

    this.refresh();

    if (api.hasToken() && !sent.has(r)) this.submit();
  }

  private refresh(err?: api.ApiError) {
    const r = this.result;
    const done = sent.get(r);
    this.status2.setText('');
    if (done) {
      this.status.setText(done.rank ? `Отправлено! Место в топе: ${done.rank}` : 'Отправлено!').setColor(UI.good);
      const serverScore = done.result?.score;
      if (serverScore !== undefined && serverScore !== r.score) {

        this.status2.setText(`Сервер пересчитал очки: ${serverScore}`).setColor(UI.warn);
      } else if (done.isPersonalBest) this.status2.setText('Новый личный рекорд!').setColor(UI.warn);
      else if (done.best) this.status2.setText(`Твой лучший счёт: ${done.best.score}`).setColor(UI.dim);
      this.action.setVisible(false);
    } else if (this.sending) {
      this.status.setText('Отправляем результат...').setColor(UI.dim);
      this.action.setVisible(false);
    } else if (!api.hasToken()) {
      this.status.setText('Результат не отправлен: ты не вошёл').setColor(UI.dim);
      this.action.setText('Войти и отправить результат').setVisible(true);
    } else if (err) {
      this.status.setText(err.message).setColor(err.offline ? UI.warn : UI.bad);
      if (err.offline) this.status2.setText('Игра работает и без сервера').setColor(UI.dim);
      this.action.setText('Отправить ещё раз').setVisible(true);
    } else {
      this.status.setText('');
      this.action.setText('Отправить результат').setVisible(true);
    }
    this.list?.fix();
  }

  private onAction() {
    if (api.hasToken()) {
      this.submit();
      return;
    }
    this.list.active = false;
    openAuth(this, {
      hint: 'Войди, чтобы отправить результат',
      onSuccess: () => {
        this.list.active = true;
        this.submit();
      },
      onCancel: () => {
        this.list.active = true;
      },
    });
  }

  private submit() {
    const r = this.result;
    if (this.sending || sent.has(r)) return;
    this.sending = true;
    this.refresh();
    api
      .submitScore(r)
      .then((res) => {
        sent.set(r, res);
        this.sending = false;
        if (this.sys.isActive()) this.refresh();
      })
      .catch((e) => {
        this.sending = false;
        if (this.sys.isActive()) this.refresh(api.toApiError(e));
      });
  }
}
