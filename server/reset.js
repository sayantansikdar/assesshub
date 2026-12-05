// Deletes the database and re-seeds demo data: `npm run reset`.
import fs from 'node:fs';
import { DB_FILE } from './config.js';

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_FILE + suffix, { force: true });

const { seedIfEmpty } = await import('./seed.js');
seedIfEmpty();
