import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');
export const DB_FILE = path.join(DATA_DIR, 'assesshub.db');
export const PORT = Number(process.env.PORT || 3000);

// Answers saved within this window after the deadline are still accepted (network lag).
export const GRACE_MS = 10_000;
