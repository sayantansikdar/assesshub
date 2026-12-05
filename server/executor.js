// Compiles and runs candidate code against stdin/stdout test cases using the
// runtimes installed on this machine. Each run gets a throwaway temp directory,
// a wall-clock limit, an output cap and a stripped environment, but it is NOT a
// security sandbox: run the server inside a container before exposing it publicly.
// In the Docker image, EXEC_UID/EXEC_GID make candidate code run as an
// unprivileged user that cannot read the database, with a process-count cap.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const INCLUDE_DIR = path.join(import.meta.dirname, 'include');
const MAX_OUTPUT = 64 * 1024;
const COMPILE_TIMEOUT_MS = 20_000;
const EXEC_UID = process.env.EXEC_UID ? Number(process.env.EXEC_UID) : undefined;
const EXEC_GID = process.env.EXEC_GID ? Number(process.env.EXEC_GID) : undefined;
const MAX_PROCS = Number(process.env.EXEC_MAX_PROCS || 0);

const LANGS = {
  python: {
    label: 'Python 3',
    file: 'main.py',
    probe: ['python3', ['--version']],
    run: () => ['python3', ['main.py']],
  },
  javascript: {
    label: 'JavaScript (Node.js)',
    file: 'main.js',
    probe: ['node', ['--version']],
    run: () => ['node', ['main.js']],
  },
  cpp: {
    label: 'C++17',
    file: 'main.cpp',
    probe: ['g++', ['--version']],
    compile: ['g++', ['-std=c++17', '-O2', '-I', INCLUDE_DIR, '-o', 'main', 'main.cpp']],
    run: (dir) => [path.join(dir, 'main'), []],
  },
  java: {
    label: 'Java',
    file: 'Main.java',
    probe: ['javac', ['-version']],
    compile: ['javac', ['-J-Xmx256m', 'Main.java']],
    run: () => ['java', ['-Xmx256m', '-Xss64m', '-cp', '.', 'Main']],
    timeFactor: 2, // JVM startup
  },
};

const available = Object.fromEntries(
  Object.entries(LANGS).map(([id, l]) => {
    const r = spawnSync(l.probe[0], l.probe[1], { stdio: 'ignore', timeout: 10_000 });
    return [id, r.status === 0];
  }),
);

export const languages = Object.entries(LANGS)
  .filter(([id]) => available[id])
  .map(([id, l]) => ({ id, label: l.label }));

export const isLanguage = (id) => Boolean(available[id]);

// Limit how many programs run at once so a burst of submissions can't starve the server.
const MAX_CONCURRENT = Number(process.env.EXEC_CONCURRENCY || Math.max(2, os.cpus().length - 1));
let active = 0;
const waiting = [];

async function withSlot(fn) {
  if (active >= MAX_CONCURRENT) await new Promise((resolve) => waiting.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

function runProcess(cmd, args, { cwd, input = '', timeoutMs }) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    // With a process cap, start through bash so `ulimit -u` applies (stops fork bombs).
    const [file, argv] = MAX_PROCS
      ? ['/bin/bash', ['-c', `ulimit -u ${MAX_PROCS}; exec "$0" "$@"`, cmd, ...args]]
      : [cmd, args];
    const child = spawn(file, argv, {
      cwd,
      uid: EXEC_UID,
      gid: EXEC_GID,
      detached: true, // own process group, so a timeout kills grandchildren too
      env: { PATH: process.env.PATH, HOME: cwd, LANG: 'C.UTF-8', TMPDIR: cwd },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let size = 0;
    let timedOut = false;
    let overflow = false;
    let settled = false;

    const kill = () => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);

    const collect = (stream) => (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT * 2) { overflow = true; kill(); return; }
      if (stream === 'out') stdout += chunk; else stderr += chunk;
    };
    child.stdout.setEncoding('utf8').on('data', collect('out'));
    child.stderr.setEncoding('utf8').on('data', collect('err'));

    const finish = (extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout: stdout.slice(0, MAX_OUTPUT),
        stderr: stderr.slice(0, MAX_OUTPUT),
        timedOut,
        overflow,
        timeMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
        ...extra,
      });
    };
    child.on('error', (err) => finish({ code: -1, spawnError: err.message }));
    child.on('close', (code, signal) => finish({ code, signal }));
    child.stdin.on('error', () => {}); // program exited without reading stdin
    child.stdin.end(input);
  });
}

const normalize = (s) =>
  String(s).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();

export const sameOutput = (actual, expected) => normalize(actual) === normalize(expected);

const scrub = (text, dir) => String(text || '').split(dir + path.sep).join('').split(dir).join('.');

/**
 * Runs `code` once per test case. A test with `output: null` is just executed
 * (custom input), otherwise the output is judged.
 * Returns { compileError?, results: [{ verdict, stdout, stderr, timeMs }] }.
 */
export async function execute({ lang, code, tests, timeLimitMs = 2000 }) {
  const L = LANGS[lang];
  if (!L || !available[lang]) throw Object.assign(new Error('Unsupported language'), { status: 400 });

  return withSlot(async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'assesshub-'));
    try {
      await fs.writeFile(path.join(dir, L.file), code);
      if (EXEC_UID !== undefined) await fs.chown(dir, EXEC_UID, EXEC_GID ?? EXEC_UID);

      if (L.compile) {
        const c = await runProcess(L.compile[0], L.compile[1], { cwd: dir, timeoutMs: COMPILE_TIMEOUT_MS });
        if (c.code !== 0) {
          const message = c.timedOut ? 'Compilation timed out' : scrub(c.stderr || c.stdout || c.spawnError || 'Compilation failed', dir);
          return {
            compileError: message.slice(0, 8000),
            results: tests.map(() => ({ verdict: 'Compilation Error', stdout: '', stderr: '', timeMs: 0 })),
          };
        }
      }

      const limit = Math.round(timeLimitMs * (L.timeFactor || 1));
      const [cmd, args] = L.run(dir);
      const results = [];
      for (const t of tests) {
        const r = await runProcess(cmd, args, { cwd: dir, input: t.input, timeoutMs: limit });
        let verdict;
        if (r.timedOut) verdict = 'Time Limit Exceeded';
        else if (r.overflow) verdict = 'Output Limit Exceeded';
        else if (r.spawnError || r.code !== 0) verdict = 'Runtime Error';
        else if (t.output == null) verdict = 'Executed';
        else verdict = sameOutput(r.stdout, t.output) ? 'Accepted' : 'Wrong Answer';
        results.push({
          verdict,
          stdout: r.stdout,
          stderr: scrub(r.stderr || r.spawnError || (r.signal && !r.timedOut ? `Killed by ${r.signal}` : ''), dir),
          timeMs: r.timeMs,
        });
      }
      return { results };
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}
