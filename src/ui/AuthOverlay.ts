import type Phaser from 'phaser';
import { GAME_W } from '../config';
import * as api from '../net/api';

type Tab = 'login' | 'register';

export interface AuthOptions {
  tab?: Tab;

  hint?: string;

  onSuccess?: (user: api.User) => void;

  onCancel?: () => void;
}

let current: AuthOverlay | null = null;

export function openAuth(scene: Phaser.Scene, opts: AuthOptions = {}): AuthOverlay {
  current?.close(false);
  current = new AuthOverlay(scene, opts);
  return current;
}

export function isAuthOpen() {
  return current !== null;
}

export class AuthOverlay {
  private root: HTMLDivElement;
  private form: HTMLFormElement;
  private user: HTMLInputElement;
  private pass: HTMLInputElement;
  private error: HTMLDivElement;
  private submit: HTMLButtonElement;
  private tabs: Record<Tab, HTMLButtonElement>;
  private tab: Tab;
  private busy = false;
  private closed = false;
  private kbWasEnabled: boolean;
  private inputWasEnabled: boolean;
  private onResize = () => this.layout();

  constructor(
    private scene: Phaser.Scene,
    private opts: AuthOptions,
  ) {
    this.tab = opts.tab ?? 'login';

    const kb = scene.input.keyboard;
    this.kbWasEnabled = kb?.enabled ?? false;
    if (kb) {
      kb.enabled = false;
      kb.resetKeys();
    }
    this.inputWasEnabled = scene.input.enabled;
    scene.input.enabled = false;

    this.root = el('div', 'auth-overlay');
    const panel = el('div', 'auth-panel');
    this.root.append(panel);

    const title = el('div', 'auth-title');
    title.textContent = 'АККАУНТ';
    panel.append(title);
    if (opts.hint) {
      const hint = el('div', 'auth-hint');
      hint.textContent = opts.hint;
      panel.append(hint);
    }

    const tabs = el('div', 'auth-tabs');
    this.tabs = {
      login: button('Вход', 'auth-tab'),
      register: button('Регистрация', 'auth-tab'),
    };
    this.tabs.login.addEventListener('click', () => this.setTab('login'));
    this.tabs.register.addEventListener('click', () => this.setTab('register'));
    tabs.append(this.tabs.login, this.tabs.register);
    panel.append(tabs);

    this.form = document.createElement('form');
    this.form.className = 'auth-form';
    this.form.noValidate = true;
    this.user = input('text', 'username');
    this.user.maxLength = 20;
    this.user.autocomplete = 'username';
    this.user.spellcheck = false;
    this.pass = input('password', 'password');
    this.pass.maxLength = 100;
    this.error = el('div', 'auth-error');
    this.submit = button('', 'auth-btn auth-primary');
    this.submit.type = 'submit';
    const cancel = button('Отмена', 'auth-btn');
    cancel.addEventListener('click', () => this.close(true));
    const row = el('div', 'auth-row');
    row.append(this.submit, cancel);
    this.form.append(label('Имя', this.user), label('Пароль', this.pass), this.error, row);
    panel.append(this.form);

    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.send();
    });

    this.root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close(true);
      }
    });
    this.root.addEventListener('keyup', (e) => e.stopPropagation());

    this.root.addEventListener('pointerdown', (e) => {
      if (e.target === this.root) this.close(true);
    });

    document.body.append(this.root);
    window.addEventListener('resize', this.onResize);
    this.layout();
    this.setTab(this.tab);

    scene.events.once('shutdown', () => this.close(false));
    setTimeout(() => this.user.focus(), 0);
  }

  private layout() {
    const canvas = this.scene.game.canvas;
    const r = canvas.getBoundingClientRect();
    const k = Math.max(0.5, r.width / GAME_W);
    Object.assign(this.root.style, {
      left: `${r.left + window.scrollX}px`,
      top: `${r.top + window.scrollY}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
    });
    this.root.style.setProperty('--k', String(k));
  }

  private setTab(tab: Tab) {
    this.tab = tab;
    this.tabs.login.classList.toggle('active', tab === 'login');
    this.tabs.register.classList.toggle('active', tab === 'register');
    this.submit.textContent = tab === 'login' ? 'Войти' : 'Создать';
    this.pass.autocomplete = tab === 'login' ? 'current-password' : 'new-password';
    this.setError('');
  }

  private setError(s: string) {
    this.error.textContent = s;
  }

  private validate(name: string, pass: string): string | null {
    if (!/^[A-Za-z0-9_-]{3,20}$/.test(name)) return 'Имя: 3–20 символов, латиница, цифры, _ и -';
    if (pass.length < 6 || pass.length > 100) return 'Пароль: от 6 до 100 символов';
    return null;
  }

  private async send() {
    if (this.busy) return;
    const name = this.user.value.trim();
    const pass = this.pass.value;
    const bad = this.validate(name, pass);
    if (bad) {
      this.setError(bad);
      return;
    }
    this.busy = true;
    this.submit.disabled = true;
    this.setError('');
    const old = this.submit.textContent;
    this.submit.textContent = '...';
    try {
      const u = this.tab === 'login' ? await api.login(name, pass) : await api.register(name, pass);
      this.close(false);
      this.opts.onSuccess?.(u);
    } catch (e) {
      if (this.closed) return;
      this.setError(api.toApiError(e).message);
      this.submit.disabled = false;
      this.submit.textContent = old;
      this.pass.focus();
    } finally {
      this.busy = false;
    }
  }

  close(cancelled: boolean) {
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener('resize', this.onResize);
    this.root.remove();
    if (current === this) current = null;

    const sys = this.scene.sys;
    if (sys && sys.isActive()) {
      if (this.scene.input.keyboard) this.scene.input.keyboard.enabled = this.kbWasEnabled;
      this.scene.input.enabled = this.inputWasEnabled;
    }
    if (cancelled) this.opts.onCancel?.();
  }
}

// ---------- Мелкие помощники DOM ----------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  return e as HTMLElementTagNameMap[K];
}

function button(text: string, cls: string) {
  const b = el('button', cls);
  b.type = 'button';
  b.textContent = text;
  return b;
}

function input(type: string, name: string) {
  const i = el('input', 'auth-input');
  i.type = type;
  i.name = name;
  return i;
}

function label(text: string, field: HTMLInputElement) {
  const l = el('label', 'auth-label');
  const s = el('span', 'auth-label-text');
  s.textContent = text;
  l.append(s, field);
  return l;
}
