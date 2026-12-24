import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const MIGRATIONS = [
  `
  CREATE TABLE users (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    username       TEXT    NOT NULL,
    username_lower TEXT    NOT NULL UNIQUE,
    password_hash  TEXT    NOT NULL,
    password_salt  TEXT    NOT NULL,
    created_at     INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT    PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user_idx ON sessions(user_id);
  CREATE INDEX sessions_expires_idx ON sessions(expires_at);

  CREATE TABLE runs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    score         INTEGER NOT NULL,
    days          INTEGER NOT NULL,
    uptime        REAL    NOT NULL,
    completed_ok  INTEGER NOT NULL,
    completed_bad INTEGER NOT NULL,
    peak_rps      REAL    NOT NULL,
    net_worth     REAL    NOT NULL,
    goals_done    INTEGER NOT NULL,
    bankrupt      INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX runs_user_score_idx ON runs(user_id, score DESC, id ASC);
  CREATE INDEX runs_score_idx ON runs(score DESC, id ASC);
  `,

  `
  DELETE FROM runs;
  ALTER TABLE runs ADD COLUMN seed INTEGER;
  ALTER TABLE runs ADD COLUMN sim_version TEXT;
  CREATE UNIQUE INDEX runs_user_seed_idx ON runs(user_id, seed) WHERE seed IS NOT NULL;
  `,
];

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  const { user_version: version } = /** @type {{user_version:number}} */ (
    db.prepare('PRAGMA user_version').get()
  );
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return db;
}
