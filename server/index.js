import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { db, tx } from './db.js';
import { PORT, GRACE_MS } from './config.js';
import {
  hashPassword, verifyPassword, createSession, destroySession, pruneSessions,
  authenticate, requireUser, requireAdmin, rateLimit,
} from './auth.js';
import { execute, languages, isLanguage } from './executor.js';
import { seedIfEmpty } from './seed.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const now = () => Date.now();
const round2 = (n) => Math.round(n * 100) / 100;
const parseJSON = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const id = (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(404, 'Not found');
  return n;
};
const codeHash = (lang, code) => crypto.createHash('sha256').update(`${lang}\0${code}`).digest('hex');

// ---------------------------------------------------------------- data access

const getTest = (testId) => db.prepare('SELECT * FROM tests WHERE id = ?').get(testId);

const testQuestions = (testId) =>
  db.prepare('SELECT * FROM questions WHERE test_id = ? ORDER BY position, id').all(testId)
    .map((q) => ({ ...q, data: JSON.parse(q.data) }));

function testSummary(t) {
  const rows = db.prepare('SELECT section, kind, marks FROM questions WHERE test_id = ? ORDER BY position, id').all(t.id);
  const sections = [];
  for (const q of rows) {
    let s = sections.find((x) => x.name === q.section);
    if (!s) sections.push((s = { name: q.section, count: 0, marks: 0, kinds: [] }));
    s.count++;
    s.marks = round2(s.marks + q.marks);
    if (!s.kinds.includes(q.kind)) s.kinds.push(q.kind);
  }
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    duration_min: t.duration_min,
    negative_mark: t.negative_mark,
    max_violations: t.max_violations,
    proctoring: Boolean(t.proctoring),
    show_results: Boolean(t.show_results),
    published: Boolean(t.published),
    question_count: rows.length,
    total_marks: round2(rows.reduce((sum, q) => sum + q.marks, 0)),
    sections,
  };
}

// What a candidate may see: no answers, explanations or hidden test cases.
function publicQuestion(q) {
  const base = { id: q.id, section: q.section, kind: q.kind, marks: q.marks };
  if (q.kind === 'mcq') return { ...base, text: q.data.text, options: q.data.options };
  const d = q.data;
  return {
    ...base,
    title: d.title,
    statement: d.statement,
    input_format: d.input_format,
    output_format: d.output_format,
    constraints: d.constraints,
    samples: d.samples,
    starter: d.starter || {},
    time_limit_ms: d.time_limit_ms,
    hidden_count: (d.hidden || []).length,
  };
}

function attemptBrief(a) {
  return a ? { id: a.id, status: a.status, score: a.score, max_score: a.max_score, submitted_at: a.submitted_at } : null;
}

function loadAttempt(req) {
  const a = db.prepare('SELECT * FROM attempts WHERE id = ?').get(id(req.params.id));
  if (!a || (a.user_id !== req.user.id && req.user.role !== 'admin')) throw new HttpError(404, 'Attempt not found');
  return a;
}

// An attempt the current user may still write to; expired attempts get submitted.
function activeAttempt(req) {
  const a = loadAttempt(req);
  if (a.user_id !== req.user.id) throw new HttpError(403, 'This is not your attempt');
  if (a.status !== 'in_progress') throw new HttpError(409, 'This test has already been submitted');
  if (now() > a.deadline + GRACE_MS) {
    finalize(a.id, 'time_up');
    throw new HttpError(409, 'Time is up. Your test has been submitted.');
  }
  return a;
}

function updateAnswer(attemptId, qid, mutate) {
  const row = db.prepare('SELECT answers, status FROM attempts WHERE id = ?').get(attemptId);
  if (!row || row.status !== 'in_progress') return false;
  const answers = parseJSON(row.answers, {});
  answers[qid] = answers[qid] || {};
  mutate(answers[qid]);
  db.prepare('UPDATE attempts SET answers = ? WHERE id = ?').run(JSON.stringify(answers), attemptId);
  return true;
}

function questionInAttempt(a, qid, kind) {
  const q = db.prepare('SELECT * FROM questions WHERE id = ? AND test_id = ?').get(Number(qid), a.test_id);
  if (!q || (kind && q.kind !== kind)) throw new HttpError(400, 'Unknown question');
  return { ...q, data: JSON.parse(q.data) };
}

function validCode(body) {
  const { lang, code } = body || {};
  if (!isLanguage(lang)) throw new HttpError(400, 'Unsupported language');
  if (typeof code !== 'string' || code.length > 64 * 1024) throw new HttpError(400, 'Code must be under 64 KB');
  return { lang, code };
}

// ------------------------------------------------------------------ grading

async function evaluateCode(q, lang, code) {
  const tests = q.data.hidden?.length ? q.data.hidden : q.data.samples;
  const out = await execute({ lang, code, tests, timeLimitMs: q.data.time_limit_ms });
  return {
    passed: out.results.filter((r) => r.verdict === 'Accepted').length,
    total: tests.length,
    verdicts: out.results.map((r) => r.verdict),
    compile_error: out.compileError || null,
    lang,
    hash: codeHash(lang, code),
    at: now(),
  };
}

const untouched = (q, lang, code) => !code || !code.trim() || code === q.data.starter?.[lang];

async function grade(attemptId) {
  const a = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
  const t = getTest(a.test_id);
  const answers = parseJSON(a.answers, {});
  const sections = [];
  const perQuestion = {};
  let score = 0;
  let max = 0;

  for (const q of testQuestions(a.test_id)) {
    let sec = sections.find((s) => s.name === q.section);
    if (!sec) sections.push((sec = { name: q.section, score: 0, max: 0, total: 0, attempted: 0, correct: 0 }));
    sec.total++;
    sec.max += q.marks;
    max += q.marks;
    const ans = answers[q.id] || {};
    let r;

    if (q.kind === 'mcq') {
      if (ans.choice == null) r = { status: 'unattempted', score: 0 };
      else if (ans.choice === q.data.answer) r = { status: 'correct', score: q.marks };
      else r = { status: 'wrong', score: -t.negative_mark };
    } else {
      const lang = ans.lang;
      const code = ans.codes?.[lang];
      if (!isLanguage(lang) || untouched(q, lang, code)) {
        r = { status: 'unattempted', score: 0 };
      } else {
        // Reuse the candidate's last "Submit code" result if the code hasn't changed since.
        const ev = ans.eval?.hash === codeHash(lang, code) ? ans.eval : await evaluateCode(q, lang, code);
        const ratio = ev.total ? ev.passed / ev.total : 0;
        r = {
          status: ratio === 1 ? 'correct' : ratio > 0 ? 'partial' : 'wrong',
          score: round2(q.marks * ratio),
          passed: ev.passed,
          total: ev.total,
          verdicts: ev.verdicts,
          compile_error: ev.compile_error,
          lang,
        };
      }
    }

    if (r.status !== 'unattempted') sec.attempted++;
    if (r.status === 'correct') sec.correct++;
    sec.score += r.score;
    score += r.score;
    perQuestion[q.id] = r;
  }

  for (const s of sections) { s.score = round2(s.score); s.max = round2(s.max); }
  db.prepare("UPDATE attempts SET status = 'submitted', score = ?, max_score = ?, result = ? WHERE id = ?")
    .run(round2(score), round2(max), JSON.stringify({ sections, questions: perQuestion }), attemptId);
}

const grading = new Map();

function finalize(attemptId, reason) {
  if (grading.has(attemptId)) return grading.get(attemptId);
  const claimed = db.prepare(`
    UPDATE attempts SET status = 'grading', submitted_at = ?, submit_reason = ?
    WHERE id = ? AND status = 'in_progress'`).run(now(), reason, attemptId);
  if (!claimed.changes) return Promise.resolve();

  const job = grade(attemptId)
    .catch((err) => {
      console.error(`Grading attempt ${attemptId} failed:`, err);
      db.prepare("UPDATE attempts SET status = 'submitted', score = 0, result = ? WHERE id = ?")
        .run(JSON.stringify({ error: 'Grading failed', sections: [], questions: {} }), attemptId);
    })
    .finally(() => grading.delete(attemptId));
  grading.set(attemptId, job);
  return job;
}

// One code execution at a time per candidate.
const busy = new Set();
async function oneAtATime(userId, fn) {
  if (busy.has(userId)) throw new HttpError(429, 'Your previous run is still in progress');
  busy.add(userId);
  try { return await fn(); } finally { busy.delete(userId); }
}

// ------------------------------------------------------------------- app

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// The static frontend may be served from another origin (e.g. GitHub Pages).
const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '5mb' }));
app.use(authenticate);
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) {
    return res.status(415).json({ error: 'Expected a JSON request' });
  }
  next();
});
app.use(express.static(path.join(import.meta.dirname, '..', 'public')));

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, college: u.college, role: u.role });

// ---- auth

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/me', (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null, languages, demo_admin: !process.env.ADMIN_PASSWORD });
});

app.post('/api/auth/register', rateLimit, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const college = String(req.body?.college || '').trim() || null;
  const password = String(req.body?.password || '');
  if (!name || name.length > 100) throw new HttpError(400, 'Please enter your name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'An account with this email already exists');

  const { lastInsertRowid } = db.prepare(
    "INSERT INTO users (name, email, college, password, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
  ).run(name, email, college?.slice(0, 200) ?? null, hashPassword(password), now());
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(lastInsertRowid);
  res.status(201).json({ user: publicUser(user), token: createSession(user.id) });
});

app.post('/api/auth/login', rateLimit, (req, res) => {
  const email = String(req.body?.email || '').trim();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !verifyPassword(String(req.body?.password || ''), user.password)) {
    throw new HttpError(401, 'Incorrect email or password');
  }
  res.json({ user: publicUser(user), token: createSession(user.id) });
});

app.post('/api/auth/logout', (req, res) => {
  if (req.sessionToken) destroySession(req.sessionToken);
  res.json({ ok: true });
});

// ---- candidate: tests

app.get('/api/tests', requireUser, (req, res) => {
  const tests = db.prepare('SELECT * FROM tests WHERE published = 1 ORDER BY created_at DESC').all();
  const attempts = db.prepare('SELECT * FROM attempts WHERE user_id = ?').all(req.user.id);
  res.json(tests.map((t) => ({ ...testSummary(t), attempt: attemptBrief(attempts.find((a) => a.test_id === t.id)) })));
});

app.get('/api/tests/:id', requireUser, (req, res) => {
  const t = getTest(id(req.params.id));
  if (!t || (!t.published && req.user.role !== 'admin')) throw new HttpError(404, 'Test not found');
  const a = db.prepare('SELECT * FROM attempts WHERE user_id = ? AND test_id = ?').get(req.user.id, t.id);
  res.json({ ...testSummary(t), attempt: attemptBrief(a) });
});

app.post('/api/tests/:id/start', requireUser, (req, res) => {
  const t = getTest(id(req.params.id));
  if (!t || (!t.published && req.user.role !== 'admin')) throw new HttpError(404, 'Test not found');
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM questions WHERE test_id = ?').get(t.id);
  if (!n) throw new HttpError(400, 'This test has no questions yet');

  const find = () => db.prepare('SELECT id, status FROM attempts WHERE user_id = ? AND test_id = ?').get(req.user.id, t.id);
  let a = find();
  if (!a) {
    const started = now();
    try {
      db.prepare('INSERT INTO attempts (user_id, test_id, started_at, deadline) VALUES (?, ?, ?, ?)')
        .run(req.user.id, t.id, started, started + t.duration_min * 60_000);
    } catch (err) {
      if (!String(err.message).includes('UNIQUE')) throw err; // double click: someone else inserted it
    }
    a = find();
  }
  res.json({ attemptId: a.id, status: a.status });
});

// ---- candidate: attempt

app.get('/api/attempts/:id', requireUser, (req, res) => {
  const a = loadAttempt(req);
  if (a.status === 'in_progress' && now() > a.deadline + GRACE_MS) {
    finalize(a.id, 'time_up');
    return res.json({ status: 'grading' });
  }
  if (a.status !== 'in_progress') return res.json({ status: a.status });
  if (a.user_id !== req.user.id) throw new HttpError(403, 'This is not your attempt');

  const t = getTest(a.test_id);
  res.json({
    status: a.status,
    now: now(),
    attempt: {
      id: a.id,
      started_at: a.started_at,
      deadline: a.deadline,
      violations: a.violations,
      max_violations: t.max_violations,
      proctoring: Boolean(t.proctoring),
    },
    test: { id: t.id, title: t.title, duration_min: t.duration_min, negative_mark: t.negative_mark },
    questions: testQuestions(t.id).map(publicQuestion),
    answers: parseJSON(a.answers, {}),
  });
});

app.put('/api/attempts/:id/answer', requireUser, (req, res) => {
  const a = activeAttempt(req);
  const q = questionInAttempt(a, req.body?.qid);
  const body = req.body;

  if ('choice' in body) {
    if (q.kind !== 'mcq') throw new HttpError(400, 'Not a multiple-choice question');
    const c = body.choice;
    if (c !== null && !(Number.isInteger(c) && c >= 0 && c < q.data.options.length)) throw new HttpError(400, 'Invalid option');
  }
  if ('code' in body) {
    if (q.kind !== 'coding') throw new HttpError(400, 'Not a coding question');
    validCode(body);
  }

  updateAnswer(a.id, q.id, (ans) => {
    if ('choice' in body) ans.choice = body.choice;
    if ('review' in body) ans.review = Boolean(body.review);
    if ('code' in body) {
      ans.lang = body.lang;
      ans.codes = { ...ans.codes, [body.lang]: body.code };
    }
  });
  res.json({ ok: true });
});

app.post('/api/attempts/:id/run', requireUser, async (req, res) => {
  const a = activeAttempt(req);
  const q = questionInAttempt(a, req.body?.qid, 'coding');
  const { lang, code } = validCode(req.body);
  updateAnswer(a.id, q.id, (ans) => { ans.lang = lang; ans.codes = { ...ans.codes, [lang]: code }; });

  const custom = typeof req.body.custom_input === 'string';
  const tests = custom ? [{ input: req.body.custom_input.slice(0, 100_000), output: null }] : q.data.samples;
  const out = await oneAtATime(req.user.id, () => execute({ lang, code, tests, timeLimitMs: q.data.time_limit_ms }));
  res.json({
    compile_error: out.compileError || null,
    results: out.results.map((r, i) => ({ ...r, input: tests[i].input, expected: tests[i].output })),
  });
});

app.post('/api/attempts/:id/evaluate', requireUser, async (req, res) => {
  const a = activeAttempt(req);
  const q = questionInAttempt(a, req.body?.qid, 'coding');
  const { lang, code } = validCode(req.body);
  updateAnswer(a.id, q.id, (ans) => { ans.lang = lang; ans.codes = { ...ans.codes, [lang]: code }; });

  const ev = await oneAtATime(req.user.id, () => evaluateCode(q, lang, code));
  let versions = [];
  updateAnswer(a.id, q.id, (ans) => {
    ans.eval = ev;
    // "Previous Versions": the last 10 submitted versions, newest first.
    ans.versions = versions = [{ lang, code, at: ev.at, passed: ev.passed, total: ev.total }, ...(ans.versions || [])].slice(0, 10);
  });
  res.json({ eval: ev, score: round2(q.marks * (ev.total ? ev.passed / ev.total : 0)), marks: q.marks, versions });
});

app.post('/api/attempts/:id/violation', requireUser, (req, res) => {
  const a = activeAttempt(req);
  const t = getTest(a.test_id);
  if (!t.proctoring) return res.json({ violations: a.violations, max: t.max_violations, submitted: false });

  const log = parseJSON(a.violation_log, []);
  log.push({ type: String(req.body?.type || 'unknown').slice(0, 40), at: now() });
  const count = a.violations + 1;
  db.prepare('UPDATE attempts SET violations = ?, violation_log = ? WHERE id = ?').run(count, JSON.stringify(log), a.id);

  const submitted = t.max_violations > 0 && count >= t.max_violations;
  if (submitted) finalize(a.id, 'violations');
  res.json({ violations: count, max: t.max_violations, submitted });
});

app.post('/api/attempts/:id/submit', requireUser, (req, res) => {
  const a = loadAttempt(req);
  if (a.user_id !== req.user.id) throw new HttpError(403, 'This is not your attempt');
  if (a.status === 'in_progress') finalize(a.id, now() >= a.deadline ? 'time_up' : 'manual');
  res.json({ ok: true });
});

app.get('/api/attempts/:id/result', requireUser, (req, res) => {
  const a = loadAttempt(req);
  if (a.status === 'in_progress' && now() > a.deadline + GRACE_MS) {
    finalize(a.id, 'time_up');
    return res.json({ status: 'grading' });
  }
  if (a.status !== 'submitted') return res.json({ status: a.status, test_id: a.test_id });

  const t = getTest(a.test_id);
  const result = parseJSON(a.result, {});
  const reveal = Boolean(t.show_results) || req.user.role === 'admin';
  const payload = {
    status: a.status,
    test: { id: t.id, title: t.title, negative_mark: t.negative_mark },
    started_at: a.started_at,
    submitted_at: a.submitted_at,
    submit_reason: a.submit_reason,
    violations: a.violations,
    show_details: reveal,
  };
  if (reveal) {
    const answers = parseJSON(a.answers, {});
    Object.assign(payload, {
      score: a.score,
      max_score: a.max_score,
      sections: result.sections || [],
      questions: testQuestions(t.id).map((q) => ({
        id: q.id,
        section: q.section,
        kind: q.kind,
        marks: q.marks,
        ...(q.kind === 'mcq'
          ? { text: q.data.text, options: q.data.options, answer: q.data.answer, explanation: q.data.explanation, choice: answers[q.id]?.choice ?? null }
          : { title: q.data.title }),
        ...(result.questions?.[q.id] || { status: 'unattempted', score: 0 }),
      })),
    });
  }
  res.json(payload);
});

// ---- admin

const TEST_FIELDS = {
  title: (v) => { const s = String(v ?? '').trim(); if (!s) throw new HttpError(400, 'Title is required'); return s.slice(0, 200); },
  description: (v) => String(v ?? '').slice(0, 5000),
  duration_min: (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 600) throw new HttpError(400, 'Duration must be 1–600 minutes'); return n; },
  negative_mark: (v) => { const n = Number(v); if (!(n >= 0 && n <= 100)) throw new HttpError(400, 'Negative marking must be 0 or more'); return n; },
  max_violations: (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 100) throw new HttpError(400, 'Max violations must be 0–100'); return n; },
  proctoring: (v) => (v ? 1 : 0),
  show_results: (v) => (v ? 1 : 0),
  published: (v) => (v ? 1 : 0),
};

function testFields(body) {
  const out = {};
  for (const [key, check] of Object.entries(TEST_FIELDS)) if (body && key in body) out[key] = check(body[key]);
  return out;
}

const str = (v, max, label, required = false) => {
  const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : '';
  if (required && !s.trim()) throw new HttpError(400, `${label} is required`);
  if (s.length > max) throw new HttpError(400, `${label} is too long`);
  return s;
};

function testCases(list, label, min, max) {
  if (!Array.isArray(list) || list.length < min || list.length > max) throw new HttpError(400, `${label}: add between ${min} and ${max} cases`);
  return list.map((c, i) => ({
    input: str(c?.input, 2_000_000, `${label} ${i + 1} input`),
    output: str(c?.output, 2_000_000, `${label} ${i + 1} output`, true),
  }));
}

function questionFields(body, kind) {
  if (!['mcq', 'coding'].includes(kind)) throw new HttpError(400, 'Question type must be mcq or coding');
  const marks = Number(body.marks);
  if (!(marks > 0 && marks <= 1000)) throw new HttpError(400, 'Marks must be a positive number');
  const position = Number.isInteger(Number(body.position)) ? Number(body.position) : 0;
  const section = String(body.section || '').trim().slice(0, 80) || (kind === 'coding' ? 'Coding' : 'General');
  const d = body.data || {};
  let data;

  if (kind === 'mcq') {
    const options = Array.isArray(d.options) ? d.options.map((o) => String(o).trim()) : [];
    if (options.length < 2 || options.length > 8 || options.some((o) => !o)) throw new HttpError(400, 'Add 2–8 non-empty options');
    const answer = Number(d.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) throw new HttpError(400, 'Pick the correct option');
    data = { text: str(d.text, 10_000, 'Question text', true), options, answer, explanation: str(d.explanation, 5000, 'Explanation') };
  } else {
    const time = Number(d.time_limit_ms ?? 2000);
    if (!Number.isInteger(time) || time < 250 || time > 10_000) throw new HttpError(400, 'Time limit must be 250–10000 ms');
    const starter = {};
    for (const [lang, code] of Object.entries(d.starter || {})) {
      if (isLanguage(lang) && typeof code === 'string' && code.trim()) starter[lang] = str(code, 64 * 1024, 'Starter code');
    }
    data = {
      title: str(d.title, 200, 'Title', true),
      statement: str(d.statement, 20_000, 'Problem statement', true),
      input_format: str(d.input_format, 5000, 'Input format'),
      output_format: str(d.output_format, 5000, 'Output format'),
      constraints: str(d.constraints, 5000, 'Constraints'),
      time_limit_ms: time,
      samples: testCases(d.samples, 'Sample', 1, 10),
      hidden: testCases(d.hidden ?? [], 'Hidden test', 0, 100),
      starter,
    };
  }
  return { section, marks, position, data };
}

app.get('/api/admin/tests', requireAdmin, (_req, res) => {
  const tests = db.prepare('SELECT * FROM tests ORDER BY created_at DESC').all();
  const counts = db.prepare(`
    SELECT test_id, COUNT(*) AS attempts, SUM(status = 'submitted') AS submitted
    FROM attempts GROUP BY test_id`).all();
  res.json(tests.map((t) => {
    const c = counts.find((x) => x.test_id === t.id);
    return { ...testSummary(t), attempts: c?.attempts || 0, submitted: c?.submitted || 0 };
  }));
});

app.post('/api/admin/tests', requireAdmin, (req, res) => {
  const f = testFields({ duration_min: 60, negative_mark: 0, max_violations: 3, proctoring: 1, show_results: 1, ...req.body, published: 0 });
  if (!f.title) throw new HttpError(400, 'Title is required');
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO tests (title, description, duration_min, negative_mark, max_violations, proctoring, show_results, published, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`).run(
    f.title, f.description ?? '', f.duration_min, f.negative_mark, f.max_violations, f.proctoring, f.show_results, now(),
  );
  res.status(201).json({ id: Number(lastInsertRowid) });
});

app.get('/api/admin/tests/:id', requireAdmin, (req, res) => {
  const t = getTest(id(req.params.id));
  if (!t) throw new HttpError(404, 'Test not found');
  res.json({ test: testSummary(t), questions: testQuestions(t.id), languages });
});

app.put('/api/admin/tests/:id', requireAdmin, (req, res) => {
  const t = getTest(id(req.params.id));
  if (!t) throw new HttpError(404, 'Test not found');
  const f = testFields(req.body);
  if (f.published) {
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM questions WHERE test_id = ?').get(t.id);
    if (!n) throw new HttpError(400, 'Add at least one question before publishing');
  }
  const keys = Object.keys(f);
  if (keys.length) {
    db.prepare(`UPDATE tests SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => f[k]), t.id);
  }
  res.json(testSummary(getTest(t.id)));
});

app.delete('/api/admin/tests/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM tests WHERE id = ?').run(id(req.params.id));
  res.json({ ok: true });
});

app.post('/api/admin/tests/:id/questions', requireAdmin, (req, res) => {
  const t = getTest(id(req.params.id));
  if (!t) throw new HttpError(404, 'Test not found');
  const kind = req.body?.kind;
  const f = questionFields(req.body || {}, kind);
  if (!f.position) {
    f.position = (db.prepare('SELECT MAX(position) AS p FROM questions WHERE test_id = ?').get(t.id).p || 0) + 1;
  }
  const { lastInsertRowid } = db.prepare('INSERT INTO questions (test_id, section, kind, position, marks, data) VALUES (?, ?, ?, ?, ?, ?)')
    .run(t.id, f.section, kind, f.position, f.marks, JSON.stringify(f.data));
  res.status(201).json({ id: Number(lastInsertRowid) });
});

app.put('/api/admin/questions/:qid', requireAdmin, (req, res) => {
  const q = db.prepare('SELECT * FROM questions WHERE id = ?').get(id(req.params.qid));
  if (!q) throw new HttpError(404, 'Question not found');
  const f = questionFields(req.body || {}, q.kind);
  db.prepare('UPDATE questions SET section = ?, position = ?, marks = ?, data = ? WHERE id = ?')
    .run(f.section, f.position, f.marks, JSON.stringify(f.data), q.id);
  res.json({ ok: true });
});

app.delete('/api/admin/questions/:qid', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM questions WHERE id = ?').run(id(req.params.qid));
  res.json({ ok: true });
});

function attemptRows(testId) {
  return db.prepare(`
    SELECT a.id, a.status, a.score, a.max_score, a.violations, a.started_at, a.submitted_at, a.submit_reason, a.result,
           u.name, u.email, u.college
    FROM attempts a JOIN users u ON u.id = a.user_id
    WHERE a.test_id = ?
    ORDER BY a.score IS NULL, a.score DESC, a.started_at`).all(testId)
    .map(({ result, ...row }) => ({ ...row, sections: parseJSON(result, {})?.sections || [] }));
}

app.get('/api/admin/tests/:id/attempts', requireAdmin, (req, res) => {
  const t = getTest(id(req.params.id));
  if (!t) throw new HttpError(404, 'Test not found');
  res.json({ test: testSummary(t), attempts: attemptRows(t.id) });
});

app.get('/api/admin/tests/:id/attempts.csv', requireAdmin, (req, res) => {
  const t = getTest(id(req.params.id));
  if (!t) throw new HttpError(404, 'Test not found');
  const rows = attemptRows(t.id);
  const sectionNames = testSummary(t).sections.map((s) => s.name);
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // keep spreadsheets from evaluating it
    return `"${s.replace(/"/g, '""')}"`;
  };
  const iso = (ms) => (ms ? new Date(ms).toISOString() : '');
  const lines = [
    ['Name', 'Email', 'College', 'Status', 'Score', 'Max score', 'Percent', ...sectionNames, 'Violations', 'Started', 'Submitted', 'Submit reason'],
    ...rows.map((r) => [
      r.name, r.email, r.college, r.status, r.score, r.max_score,
      r.max_score ? round2((r.score / r.max_score) * 100) : '',
      ...sectionNames.map((n) => r.sections.find((s) => s.name === n)?.score ?? ''),
      r.violations, iso(r.started_at), iso(r.submitted_at), r.submit_reason,
    ]),
  ];
  const slug = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'test';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-results.csv"`);
  res.send(lines.map((l) => l.map(cell).join(',')).join('\n'));
});

app.get('/api/admin/attempts/:id', requireAdmin, (req, res) => {
  const a = db.prepare('SELECT * FROM attempts WHERE id = ?').get(id(req.params.id));
  if (!a) throw new HttpError(404, 'Attempt not found');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(a.user_id);
  const t = getTest(a.test_id);
  res.json({
    attempt: { ...a, answers: parseJSON(a.answers, {}), violation_log: parseJSON(a.violation_log, []), result: parseJSON(a.result, null) },
    user: publicUser(user),
    test: testSummary(t),
    questions: testQuestions(t.id),
  });
});

app.delete('/api/admin/attempts/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM attempts WHERE id = ?').run(id(req.params.id));
  res.json({ ok: true });
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on our side' : err.message });
});

// ---------------------------------------------------------------- startup

seedIfEmpty();
pruneSessions();
// A crash mid-grading leaves attempts stuck in 'grading'; grade them again.
const stuck = tx(() => {
  const rows = db.prepare("SELECT id, submit_reason FROM attempts WHERE status = 'grading'").all();
  db.prepare("UPDATE attempts SET status = 'in_progress' WHERE status = 'grading'").run();
  return rows;
});
for (const a of stuck) finalize(a.id, a.submit_reason || 'manual');

// Submit attempts whose time ran out while the candidate was away.
setInterval(() => {
  const expired = db.prepare("SELECT id FROM attempts WHERE status = 'in_progress' AND deadline < ?").all(now() - GRACE_MS);
  for (const { id: attemptId } of expired) finalize(attemptId, 'time_up');
}, 15_000);

app.listen(PORT, () => {
  console.log(`AssessHub running at http://localhost:${PORT}`);
  console.log(`Code execution languages: ${languages.map((l) => l.label).join(', ') || 'none found'}`);
});
