import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { DATA_DIR, DB_FILE } from './config.js';

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_FILE);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  college    TEXT,
  password   TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tests (
  id             INTEGER PRIMARY KEY,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  duration_min   INTEGER NOT NULL DEFAULT 60,
  negative_mark  REAL NOT NULL DEFAULT 0,
  max_violations INTEGER NOT NULL DEFAULT 3,
  proctoring     INTEGER NOT NULL DEFAULT 1,
  show_results   INTEGER NOT NULL DEFAULT 1,
  published      INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);

-- data is JSON. mcq: {text, options[], answer, explanation}
-- coding: {title, statement, input_format, output_format, constraints,
--          samples[{input,output}], hidden[{input,output}], starter{lang: code}, time_limit_ms}
CREATE TABLE IF NOT EXISTS questions (
  id       INTEGER PRIMARY KEY,
  test_id  INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  section  TEXT NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN ('mcq', 'coding')),
  position INTEGER NOT NULL DEFAULT 0,
  marks    REAL NOT NULL DEFAULT 1,
  data     TEXT NOT NULL
);

-- answers is JSON keyed by question id: {choice, review, lang, codes{lang: code}, eval}
CREATE TABLE IF NOT EXISTS attempts (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  test_id       INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'grading', 'submitted')),
  started_at    INTEGER NOT NULL,
  deadline      INTEGER NOT NULL,
  submitted_at  INTEGER,
  submit_reason TEXT,
  answers       TEXT NOT NULL DEFAULT '{}',
  violations    INTEGER NOT NULL DEFAULT 0,
  violation_log TEXT NOT NULL DEFAULT '[]',
  score         REAL,
  max_score     REAL,
  result        TEXT,
  UNIQUE (user_id, test_id)
);

CREATE TABLE IF NOT EXISTS seed_log (
  key TEXT PRIMARY KEY,
  at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_questions_test ON questions(test_id, position);
CREATE INDEX IF NOT EXISTS idx_attempts_test ON attempts(test_id);
`);

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
