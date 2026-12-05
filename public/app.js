// AssessHub client: a hash-routed single page app with no build step.

const app = document.getElementById('app');
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => (n == null ? '–' : Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const initials = (name) => String(name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const when = (ms) => (ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '–');
const LETTERS = 'ABCDEFGH';

function hms(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
function duration(ms) {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return m ? `${m}m ${s}s` : `${s}s`;
}
// Light formatting for statements: paragraphs, `code`, **bold**, and
// Markdown-style pipe tables (a block whose lines all start with "|").
function rich(text) {
  const inline = (s) => s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return esc(text).split(/\n{2,}/).map((block) => {
    const lines = block.trim().split('\n');
    if (lines.length > 1 && lines.every((l) => l.trim().startsWith('|'))) {
      const rows = lines
        .filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)) // separator row
        .map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim())));
      const [head, ...body] = rows;
      return `<div class="table-wrap"><table class="q-table"><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead>`
        + `<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    return `<p>${inline(block).replace(/\n/g, '<br>')}</p>`;
  }).join('');
}
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
};

// Empty when the API is served from the same origin; config.js sets it when
// the frontend is hosted separately (GitHub Pages).
const API_BASE = String(window.ASSESSHUB_API || '').replace(/\/+$/, '');
const auth = {
  get token() { try { return localStorage.getItem('ah:token'); } catch { return null; } },
  set token(value) { try { value ? localStorage.setItem('ah:token', value) : localStorage.removeItem('ah:token'); } catch {} },
};

async function request(path, { method = 'GET', body, timeoutMs } = {}) {
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    });
  } catch {
    const err = new Error('Cannot reach the server. Check your connection and try again.');
    err.network = true;
    throw err;
  }
  if (res.status === 401 && state.me) { auth.token = null; state.me = null; route(); }
  return res;
}

async function api(path, options) {
  const res = await request(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(message, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 3800);
}

function modal({ title, body, actions = [], wide = false, dismissible = true, onMount }) {
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Close">×</button></div>
      <div class="modal-body">${body}</div>
      <div class="modal-foot">${actions.map((a, i) => `<button class="btn ${a.cls || ''}" data-act="${i}">${esc(a.label)}</button>`).join('')}</div>
    </div>`;
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape' && dismissible) close(); };
  el.addEventListener('click', async (e) => {
    if ((e.target === el && dismissible) || e.target.closest('[data-close]')) return close();
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const action = actions[Number(btn.dataset.act)];
    if (action.onClick) await action.onClick({ close, el, btn });
    else close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(el);
  onMount?.(el);
  $('input, textarea, select', el)?.focus();
  return { el, close };
}

function confirmModal(title, message, label = 'Confirm', cls = 'btn-danger') {
  return new Promise((resolve) => {
    modal({
      title,
      body: `<p>${message}</p>`,
      actions: [
        { label: 'Cancel', cls: 'btn-ghost', onClick: ({ close }) => { close(); resolve(false); } },
        { label, cls, onClick: ({ close }) => { close(); resolve(true); } },
      ],
    });
  });
}

// ------------------------------------------------------------------ routing

const state = { me: null, languages: [], next: null };
let teardown = null;

const routes = [
  [/^#\/dashboard$/, viewDashboard],
  [/^#\/test\/(\d+)$/, viewInstructions],
  [/^#\/attempt\/(\d+)$/, viewRunner],
  [/^#\/result\/(\d+)$/, viewResult],
  [/^#\/submitted\/(\d+)$/, viewSubmitted],
  [/^#\/admin$/, viewAdmin, true],
  [/^#\/admin\/test\/(\d+)$/, viewAdminTest, true],
  [/^#\/admin\/test\/(\d+)\/results$/, viewAdminResults, true],
  [/^#\/admin\/attempt\/(\d+)$/, viewAdminAttempt, true],
];

const home = () => (state.me?.role === 'admin' ? '#/admin' : '#/dashboard');

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  if (teardown) { const t = teardown; teardown = null; try { t(); } catch {} }
  const hash = location.hash;
  if (!state.me) {
    if (!['', '#/', '#/login', '#/register'].includes(hash)) state.next = hash;
    return viewAuth(hash === '#/register' ? 'register' : 'login');
  }
  for (const [re, view, adminOnly] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    if (adminOnly && state.me.role !== 'admin') return go('#/dashboard');
    try {
      await view(...m.slice(1));
    } catch (err) {
      if (err.status === 401) return;
      app.innerHTML = shell(`<div class="error-state"><h2>Something went wrong</h2><p class="muted">${esc(err.message)}</p><a class="btn" href="${home()}">Go back home</a></div>`);
      bindShell();
    }
    return;
  }
  go(home());
}

function shell(content, active = '') {
  const me = state.me;
  return `
    <header class="topbar">
      <a class="brand" href="${home()}"><span class="logo">A</span>AssessHub</a>
      <nav class="topnav">
        ${me.role === 'admin' ? `<a href="#/admin" class="${active === 'admin' ? 'active' : ''}">Manage tests</a>` : ''}
        <a href="#/dashboard" class="${active === 'dashboard' ? 'active' : ''}">${me.role === 'admin' ? 'Candidate view' : 'My tests'}</a>
      </nav>
      <span class="spacer"></span>
      <div class="userbox">
        <span class="avatar">${esc(initials(me.name))}</span>
        <div><div class="uname">${esc(me.name)}</div><div class="urole">${esc(me.role)}</div></div>
        <button class="btn btn-ghost btn-sm" data-logout>Sign out</button>
      </div>
    </header>
    <main class="page">${content}</main>`;
}

function bindShell() {
  $('[data-logout]')?.addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    auth.token = null;
    state.me = null;
    go('#/login');
  });
}

// --------------------------------------------------------------------- auth

function viewAuth(mode) {
  const login = mode === 'login';
  app.innerHTML = `
    <div class="auth">
      <aside class="auth-hero">
        <div class="brand"><span class="logo">A</span>AssessHub</div>
        <h1>Aptitude and coding assessments in one place.</h1>
        <p>Timed aptitude sections and live coding rounds, evaluated automatically and proctored in the browser.</p>
        <ul class="hero-points">
          <li><span>⏱</span><span>Sectioned, timed tests with a question palette and mark-for-review</span></li>
          <li><span>&lt;/&gt;</span><span>Write code in Python, JavaScript, C++ or Java and run it against real test cases</span></li>
          <li><span>◎</span><span>Full-screen proctoring with tab-switch detection and auto-submit</span></li>
          <li><span>▤</span><span>Instant score reports with section-wise breakdown</span></li>
        </ul>
      </aside>
      <section class="auth-panel">
        <form class="auth-form" novalidate>
          <div style="display:grid;gap:6px">
            <h2>${login ? 'Sign in' : 'Create your account'}</h2>
            <p class="muted">${login ? 'Welcome back. Sign in to see your assigned tests.' : 'Register as a candidate to take assessments.'}</p>
          </div>
          ${login ? '' : `
            <div class="field"><label for="name">Full name</label><input class="input" id="name" name="name" autocomplete="name" required></div>
            <div class="field"><label for="college">College / university <span class="faint">(optional)</span></label><input class="input" id="college" name="college" autocomplete="organization"></div>`}
          <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="email" required></div>
          <div class="field"><label for="password">Password</label><input class="input" id="password" name="password" type="password" autocomplete="${login ? 'current-password' : 'new-password'}" required minlength="6"></div>
          <p class="form-error" role="alert"></p>
          <button class="btn btn-primary btn-lg btn-block" type="submit">${login ? 'Sign in' : 'Create account'}</button>
          <p class="muted small" style="text-align:center">${login ? `New here? <a href="#/register">Create an account</a>` : `Already registered? <a href="#/login">Sign in</a>`}</p>
          ${login && state.demoAdmin ? `
            <div class="demo-box">
              <div><strong>Local development</strong></div>
              <div>Admin: <button type="button" data-demo="admin@assesshub.dev:admin123">admin@assesshub.dev</button> / admin123</div>
            </div>` : ''}
        </form>
      </section>
    </div>`;

  const form = $('.auth-form');
  $$('[data-demo]').forEach((b) => b.addEventListener('click', () => {
    const [email, password] = b.dataset.demo.split(':');
    form.email.value = email;
    form.password.value = password;
  }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    const data = Object.fromEntries(new FormData(form));
    btn.disabled = true;
    try {
      const r = await api(login ? '/auth/login' : '/auth/register', { method: 'POST', body: data });
      auth.token = r.token;
      state.me = r.user;
      const next = state.next;
      state.next = null;
      go(next || home());
    } catch (err) {
      $('.form-error', form).textContent = err.message;
      btn.disabled = false;
    }
  });
}

// ----------------------------------------------------------------- candidate

function attemptBadge(a) {
  if (!a) return '<span class="badge">Not started</span>';
  if (a.status === 'in_progress') return '<span class="badge warn">In progress</span>';
  if (a.status === 'grading') return '<span class="badge info">Evaluating</span>';
  return '<span class="badge ok">Completed</span>';
}

async function viewDashboard() {
  const tests = await api('/tests');
  const first = state.me.name.split(' ')[0];
  const card = (t) => {
    const a = t.attempt;
    let action;
    if (!a) action = `<a class="btn btn-primary" href="#/test/${t.id}">Start test</a>`;
    else if (a.status === 'in_progress') action = `<a class="btn btn-primary" href="#/test/${t.id}">Resume</a>`;
    else action = `<a class="btn" href="#/result/${a.id}">View result</a>`;
    const score = a?.status === 'submitted' && a.score != null ? `<span class="muted small">Score <b style="color:var(--text)">${fmt(a.score)}</b> / ${fmt(a.max_score)}</span>` : '';
    return `
      <article class="card test-card">
        <div style="display:flex;gap:10px;align-items:flex-start"><h3 style="flex:1">${esc(t.title)}</h3>${attemptBadge(a)}</div>
        ${t.description ? `<p class="desc">${esc(t.description)}</p>` : ''}
        <div class="meta"><span><b>${t.duration_min}</b> min</span><span><b>${t.question_count}</b> questions</span><span><b>${fmt(t.total_marks)}</b> marks</span></div>
        <div class="chips">${t.sections.map((s) => `<span class="tag">${esc(s.name)} · ${s.count}</span>`).join('')}</div>
        <div class="foot">${score}<span class="spacer"></span>${action}</div>
      </article>`;
  };
  app.innerHTML = shell(`
    <div class="page-head"><div><h1>Hi, ${esc(first)}</h1><p class="muted">These are the assessments available to you. Each test can be attempted once.</p></div></div>
    ${tests.length ? `<div class="test-grid">${tests.map(card).join('')}</div>` : '<div class="card empty">No tests are open right now. Check back later.</div>'}`, 'dashboard');
  bindShell();
}

// ---- assessment session: shared chrome and rules

function sessionTop(center = '') {
  return `
    <header class="hp-top">
      <div class="hp-brand"><span class="logo">A</span>AssessHub</div>
      <div class="hp-top-center">${center}</div>
      <div class="hp-user">${esc(state.me.name)}</div>
    </header>`;
}

// t: { duration_min, negative_mark, proctoring, max_violations, hasCoding }
function rulesHTML(t) {
  const langs = state.languages.map((l) => l.label).join(', ');
  return `
    <ol class="rules">
      <li>The test lasts <b>${t.duration_min} minutes</b>. The timer keeps running even if the window closes, and the test is submitted automatically when time runs out.</li>
      <li>Move between questions with the numbers on the left or with <b>Previous Question</b> / <b>Next Question</b>. Click the ☆ next to a question number to mark it for review.</li>
      <li>Multiple-choice questions carry the marks shown in the question header.${t.negative_mark ? ` Each wrong answer deducts <b>${fmt(t.negative_mark)}</b> mark(s); unanswered questions score zero.` : ' There is no negative marking.'}</li>
      ${t.hasCoding ? `<li>For coding questions, <b>Run Code</b> runs your program on the first sample input (or your own input when <b>Test against custom input</b> is ticked). <b>Run Tests</b> checks all sample cases. <b>Submit &amp; Continue Coding</b> evaluates your code against the hidden test cases and saves it under <b>Previous Versions</b>; marks are proportional to the hidden cases passed. Your latest code is graded when the test ends. Languages: ${esc(langs)}.</li>` : ''}
      <li>Your answers are saved automatically. Click <b>End Test</b> when you are done.</li>
      ${t.proctoring ? `<li>This test is <b>proctored</b>. Keep your webcam on and your <b>entire screen shared</b> throughout, and stay in full-screen mode. Turning off the camera, stopping screen sharing, leaving full screen, or switching tabs or windows is recorded as a violation.${t.max_violations ? ` After <b>${t.max_violations}</b> violation(s) your test is submitted automatically.` : ''} The camera and screen are only checked in your browser; nothing is recorded or uploaded.</li>` : ''}
    </ol>`;
}

function structureTable(sections) {
  return `
    <table class="hp-table">
      <thead><tr><th>Groups</th><th>Type of Questions</th><th>No. of Questions</th><th>Marks</th></tr></thead>
      <tbody>${sections.map((s) => `<tr><td>${esc(s.name)}</td><td>${s.kinds.map((k) => (k === 'mcq' ? 'Multiple Choice' : 'Coding')).join(', ')}</td><td>${s.count}</td><td>${fmt(s.marks)}</td></tr>`).join('')}</tbody>
    </table>`;
}

const TERMS_HTML = `
  <p><b>Terms of Use.</b> This assessment must be taken by the registered candidate alone, without outside help, other people, or additional devices. Attempts that break the rules may be disqualified.</p>
  <p><b>Privacy.</b> AssessHub stores your name, email, answers, code, scores and a log of proctoring events (such as leaving full screen). Your webcam and screen are checked only in your browser and are never recorded or uploaded.</p>`;

async function viewInstructions(id) {
  const t = await api(`/tests/${id}`);
  if (t.attempt && t.attempt.status !== 'in_progress') return go(`#/result/${t.attempt.id}`);
  const resuming = t.attempt?.status === 'in_progress';
  const rules = { ...t, hasCoding: t.sections.some((s) => s.kinds.includes('coding')) };

  app.innerHTML = `
    <div class="hp-page">
      ${sessionTop('<a class="hp-link" href="#/dashboard">← My tests</a>')}
      <section class="hp-welcome">
        <div class="hp-welcome-inner">
          <h1>Welcome <b>${esc(state.me.name)}</b> to the online assessment for <b>${esc(t.title)}</b>.</h1>
          <div class="hp-start">
            <label class="hp-agree"><input type="checkbox" id="agree"> <span>I agree to the <a href="#" data-terms>Terms of Use</a> &amp; <a href="#" data-terms>Privacy Policy</a></span></label>
            <button class="hp-start-btn" id="start" disabled>${resuming ? 'Resume Test' : 'Start Test'}</button>
          </div>
        </div>
      </section>
      <main class="hp-instr">
        <p class="hp-lead">Please read the instructions carefully before you start the test.</p>
        <div class="hp-cards">
          <section><h4>TEST DURATION</h4><div class="hp-card-box"><div class="big">${t.duration_min} Minutes</div><p>After ${t.duration_min} minutes, your test will be auto submitted</p></div></section>
          <section><h4>NUMBER OF ATTEMPTS</h4><div class="hp-card-box"><div class="big">Only 1 Attempt</div><p>DO NOT close the browser without submitting the test. If it closes, sign in again to resume; the timer keeps running.</p></div></section>
        </div>
        <h4>TEST STRUCTURE</h4>
        ${structureTable(t.sections)}
        <h4>SPECIAL INSTRUCTIONS</h4>
        <div class="hp-special">
          <p>Welcome to the ${esc(t.title)}.</p>
          <p>Test Duration: ${t.duration_min} Minutes</p>
          ${t.description ? `<p>${esc(t.description)}</p>` : ''}
          <p>Important Instructions:</p>
          ${rulesHTML(rules)}
        </div>
      </main>
    </div>`;

  $$('[data-terms]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    modal({ title: 'Terms of Use & Privacy Policy', body: TERMS_HTML, actions: [{ label: 'Close', cls: 'btn-primary' }] });
  }));

  const start = $('#start');
  let starting = false;
  $('#agree').addEventListener('change', (e) => { start.disabled = !e.target.checked; });
  teardown = () => { if (!starting) { stopCamera(); stopScreenShare(); } };

  const begin = async () => {
    starting = true;
    start.disabled = true;
    try {
      const r = await api(`/tests/${id}/start`, { method: 'POST' });
      go(r.status === 'in_progress' ? `#/attempt/${r.attemptId}` : `#/result/${r.attemptId}`);
    } catch (err) {
      toast(err.message, 'error');
      starting = false;
      start.disabled = !$('#agree').checked;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
  };
  start.addEventListener('click', () => (t.proctoring ? proctorSetup(begin) : begin()));
}

// Two steps before a proctored test: camera check, then entire-screen share
// (which also enters full screen, from the same click).
function proctorSetup(onReady) {
  const m = modal({ title: 'Camera Check', body: '<div class="setup" id="setup"></div>', wide: true, dismissible: true });
  const body = $('#setup', m.el);
  const title = $('.modal-head h3', m.el);

  const cameraStep = async () => {
    title.textContent = 'Camera Check';
    body.innerHTML = `
      <p>Make sure your full face is clearly visible and well lit. Your camera must stay on for the whole test.</p>
      <div class="cam-preview"><video id="setupCam" autoplay muted playsinline></video><span class="cam-placeholder" id="camPlaceholder">Camera is off</span></div>
      <div class="cam-status" id="camStatus"><span class="dot"></span><span>Camera check required</span></div>
      <div class="setup-actions"><button class="btn" id="camBtn">Turn on camera</button><button class="btn btn-primary" id="camNext" disabled>Next</button></div>`;
    const check = async () => {
      const status = $('#camStatus', body);
      try {
        $('#setupCam', body).srcObject = await startCamera();
        $('#camPlaceholder', body).hidden = true;
        status.className = 'cam-status ok';
        status.innerHTML = '<span class="dot"></span><span>Camera is working</span>';
        $('#camBtn', body).hidden = true;
        $('#camNext', body).disabled = false;
      } catch (err) {
        status.className = 'cam-status bad';
        status.innerHTML = `<span class="dot"></span><span>${esc(cameraError(err))}</span>`;
        $('#camBtn', body).textContent = 'Try again';
      }
    };
    $('#camBtn', body).addEventListener('click', check);
    $('#camNext', body).addEventListener('click', shareStep);
    if (cameraLive() || (await cameraPermitted())) check();
  };

  const shareStep = () => {
    title.textContent = 'Share Screen';
    body.innerHTML = `
      <p>Please select <b>Your Entire Screen</b> in the next step to proceed further.</p>
      <div class="share-demo" aria-hidden="true">
        <div class="share-picker">
          <div><b>Choose what to share</b></div>
          <div class="tabs"><span>Browser tab</span><span>Window</span><span class="on">Entire screen</span></div>
          <div class="tile">Entire screen</div>
          <div class="foot"><span>Cancel</span><span class="go">Share</span></div>
        </div>
      </div>
      <p class="small muted">Your screen is not recorded or uploaded. Sharing stops when you end the test.</p>
      <p class="form-error" id="shareErr"></p>
      <div class="setup-actions"><button class="btn btn-primary btn-lg" id="shareOk">OK</button></div>`;
    $('#shareOk', body).addEventListener('click', async () => {
      // Both need the click's user activation, so call them before any await.
      const sharing = startScreenShare();
      if (document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      try {
        await sharing;
        m.close();
        onReady();
      } catch (err) {
        $('#shareErr', body).textContent = shareError(err);
      }
    });
  };

  cameraStep();
}

// ---- screen share (checked locally only; nothing is recorded or uploaded)

const screenShare = { stream: null };

function startScreenShare() {
  if (screenLive()) return Promise.resolve(screenShare.stream);
  if (!navigator.mediaDevices?.getDisplayMedia) return Promise.reject(Object.assign(new Error('unsupported'), { name: 'NotSupportedError' }));
  return navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'monitor' },
    audio: false,
    monitorTypeSurfaces: 'include',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
  }).then((stream) => {
    const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
    if (surface && surface !== 'monitor') {
      stream.getTracks().forEach((track) => track.stop());
      throw Object.assign(new Error('wrong surface'), { name: 'WrongSurfaceError' });
    }
    screenShare.stream = stream;
    return stream;
  });
}

function stopScreenShare() {
  screenShare.stream?.getTracks().forEach((track) => track.stop());
  screenShare.stream = null;
}

const screenLive = () => Boolean(screenShare.stream?.getVideoTracks().some((t) => t.readyState === 'live'));

function shareError(err) {
  if (err?.name === 'NotStarted') return '';
  if (err?.name === 'WrongSurfaceError') return 'Please share your Entire Screen, not a tab or a window.';
  if (err?.name === 'NotAllowedError') return 'Screen sharing was cancelled or blocked. Click OK and choose Entire screen.';
  if (err?.name === 'NotSupportedError') return 'This browser cannot share the screen. Use a recent Chrome on a laptop or desktop.';
  return 'Could not start screen sharing. Try again.';
}

// ---- webcam (shown locally only; nothing is recorded or uploaded)

const cam = { stream: null };

async function startCamera() {
  if (cameraLive()) return cam.stream;
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
  cam.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user' }, audio: false });
  return cam.stream;
}

function stopCamera() {
  cam.stream?.getTracks().forEach((track) => track.stop());
  cam.stream = null;
}

const cameraLive = () => Boolean(cam.stream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled));

async function cameraPermitted() {
  try { return (await navigator.permissions.query({ name: 'camera' })).state === 'granted'; } catch { return false; }
}

function cameraError(err) {
  if (err?.name === 'NotAllowedError') return "Camera access is blocked. Allow it in your browser's site settings, then try again.";
  if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') return 'No camera found. Connect a webcam and try again.';
  if (err?.name === 'NotReadableError') return 'Your camera is in use by another app. Close it and try again.';
  if (err?.name === 'NotSupportedError') return 'This browser cannot use the camera here. Use a recent Chrome over HTTPS.';
  return 'Could not start the camera. Try again.';
}

// --------------------------------------------------------------------- runner

const MONACO_BASE = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min';
const MONACO_LANG = { python: 'python', javascript: 'javascript', cpp: 'cpp', java: 'java' };
let monacoPromise = null;

function loadMonaco() {
  if (monacoPromise) return monacoPromise;
  monacoPromise = new Promise((resolve) => {
    const giveUp = setTimeout(() => resolve(null), 12000);
    const done = (m) => { clearTimeout(giveUp); resolve(m); };
    const script = document.createElement('script');
    script.src = `${MONACO_BASE}/vs/loader.js`;
    script.onerror = () => done(null);
    script.onload = () => {
      window.MonacoEnvironment = {
        getWorkerUrl: () => `data:text/javascript;charset=utf-8,${encodeURIComponent(
          `self.MonacoEnvironment={baseUrl:'${MONACO_BASE}/'};importScripts('${MONACO_BASE}/vs/base/worker/workerMain.js');`)}`,
      };
      window.require.config({ paths: { vs: `${MONACO_BASE}/vs` } });
      window.require(['vs/editor/editor.main'], () => done(window.monaco), () => done(null));
    };
    document.head.append(script);
  });
  return monacoPromise;
}

function createMonaco(monaco, host, value, lang) {
  host.innerHTML = '';
  const ed = monaco.editor.create(host, {
    value,
    language: MONACO_LANG[lang],
    theme: 'vs',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 14,
    fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
    scrollBeyondLastLine: false,
    tabSize: 4,
    padding: { top: 12 },
    renderLineHighlight: 'all',
  });
  return {
    getValue: () => ed.getValue(),
    setValue: (v) => ed.setValue(v),
    setLanguage: (l) => monaco.editor.setModelLanguage(ed.getModel(), MONACO_LANG[l]),
    onChange: (fn) => ed.onDidChangeModelContent(fn),
    onRun: (fn) => ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, fn),
    dispose: () => { ed.getModel()?.dispose(); ed.dispose(); },
  };
}

function createTextarea(host, value) {
  host.innerHTML = '<textarea class="editor-fallback" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>';
  const ta = $('textarea', host);
  ta.value = value;
  const listeners = [];
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end');
      listeners.forEach((fn) => fn());
    }
  });
  ta.addEventListener('input', () => listeners.forEach((fn) => fn()));
  return {
    getValue: () => ta.value,
    setValue: (v) => { ta.value = v; listeners.forEach((fn) => fn()); },
    setLanguage: () => {},
    onChange: (fn) => listeners.push(fn),
    onRun: (fn) => ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); fn(); } }),
    dispose: () => {},
  };
}

let R = null; // runner state

// Repeating, rotated candidate email over the test area, so screenshots and
// photos of the screen identify who took them.
function watermark(text) {
  const t = String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='360' height='200'>`
    + `<text x='180' y='100' text-anchor='middle' dominant-baseline='middle' transform='rotate(-24 180 100)' `
    + `font-family='Inter, Arial, sans-serif' font-size='15' font-weight='600' fill='#6b7280' fill-opacity='0.16'>${t}</text></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

async function viewRunner(id) {
  const data = await api(`/attempts/${id}`);
  if (data.status !== 'in_progress') return go(`#/result/${id}`);

  R = {
    id: Number(id),
    test: data.test,
    questions: data.questions,
    answers: data.answers || {},
    offset: data.now - Date.now(),
    deadline: data.attempt.deadline,
    violations: data.attempt.violations,
    maxViolations: data.attempt.max_violations,
    proctoring: data.attempt.proctoring,
    sections: [...new Set(data.questions.map((q) => q.section))],
    idx: 0,
    visited: new Set(),
    editor: null,
    editorToken: 0,
    pendingSave: null,
    saveTimer: null,
    outputs: {},
    customInput: {},
    customOn: {},
    edTab: {},
    expanded: false,
    busy: false,
    listeners: [],
    lastFlag: 0,
    picking: false,
    closed: false,
    ending: false,
  };
  const saved = store.get(`ah:run:${R.id}`);
  if (saved) {
    R.idx = Math.min(Math.max(0, saved.idx || 0), R.questions.length - 1);
    R.visited = new Set(saved.visited || []);
  }

  const overlay = (id, icon, heading, text, button) => `
    <div class="fs-overlay ${id === 'camOverlay' ? 'cam-overlay' : id === 'shareOverlay' ? 'share-overlay' : ''}" id="${id}" hidden>
      <div class="fs-card">
        <div class="fs-icon">${icon}</div>
        <h2>${heading}</h2>
        <p class="muted">${text}</p>
        <p class="small" data-error style="color:var(--bad)"></p>
        <button class="btn btn-primary btn-lg" data-retry>${button}</button>
      </div>
    </div>`;

  app.innerHTML = `
    <div class="hp-session" id="runner">
      ${sessionTop('<button class="hp-instr-btn" id="showInstr"><span class="qmark">?</span> Instructions</button>')}
      <div class="hp-subbar">
        ${R.proctoring ? `
          <div class="hp-cam"><video id="camVideo" autoplay muted playsinline></video></div>
          <span class="hp-badge" id="camBadge"><i></i>Camera on</span>
          <span class="hp-badge" id="shareBadge"><i></i>Screen shared</span>
          <span class="vio" id="vio"></span>` : ''}
        <span class="spacer"></span>
        <span class="hp-timer" id="timer">TIME LEFT: <b id="clock">--:--:--</b></span>
      </div>
      <div class="hp-body">
        <nav class="hp-qnav" id="qnav" aria-label="Questions"></nav>
        <main class="hp-main" id="qpane"></main>
        <div class="watermark" aria-hidden="true"></div>
      </div>
      <footer class="hp-foot">
        <div></div>
        <div class="hp-foot-center">
          <button class="hp-prev" id="prevQ">Previous Question</button>
          <button class="hp-next" id="nextQ">Next Question</button>
        </div>
        <div class="hp-foot-right"><button class="hp-end" id="endTest">End Test</button></div>
      </footer>
    </div>
    ${overlay('camOverlay', '◉', 'Camera required', 'This test must be taken with your webcam on. Turn it back on to continue; the timer keeps running.', 'Turn on camera')}
    ${overlay('shareOverlay', '▣', 'Share your entire screen', 'This test requires your entire screen to be shared. Share it again to continue; the timer keeps running.', 'Share screen')}
    ${overlay('fsOverlay', '⛶', 'Return to full screen', 'This test must be taken in full-screen mode. Leaving full screen, switching tabs or windows is recorded as a violation.', 'Enter full screen')}`;

  $('.watermark').style.backgroundImage = watermark(state.me.email);
  $('#endTest').addEventListener('click', confirmSubmit);
  $('#prevQ').addEventListener('click', () => showQuestion(R.idx - 1));
  $('#nextQ').addEventListener('click', () => showQuestion(R.idx + 1));
  $('#showInstr').addEventListener('click', showInstructions);
  $('#fsOverlay [data-retry]').addEventListener('click', () => document.documentElement.requestFullscreen().catch(() => toast('Your browser blocked full screen. Try again.', 'error')));
  $('#qnav').addEventListener('click', (e) => {
    const star = e.target.closest('[data-star]');
    if (star) {
      const i = Number(star.dataset.star);
      const q = R.questions[i];
      setAnswer(q, { review: !R.answers[q.id]?.review });
      if (i === R.idx && q.kind === 'mcq') showQuestion(i); // refresh its "Mark for review" link
      return;
    }
    const item = e.target.closest('[data-goto]');
    if (item) showQuestion(Number(item.dataset.goto));
  });

  renderViolations();
  showQuestion(R.idx);
  startTimer();
  setupProctoring();
  teardown = closeRunner;
}

function showInstructions() {
  const sections = R.sections.map((name) => {
    const qs = R.questions.filter((q) => q.section === name);
    return { name, count: qs.length, marks: qs.reduce((n, q) => n + q.marks, 0), kinds: [...new Set(qs.map((q) => q.kind))] };
  });
  modal({
    title: 'Instructions',
    wide: true,
    body: `${structureTable(sections)}${rulesHTML({
      duration_min: R.test.duration_min,
      negative_mark: R.test.negative_mark,
      proctoring: R.proctoring,
      max_violations: R.maxViolations,
      hasCoding: R.questions.some((q) => q.kind === 'coding'),
    })}`,
    actions: [{ label: 'Close', cls: 'btn-primary' }],
  });
}

function persistRunState() {
  store.set(`ah:run:${R.id}`, { idx: R.idx, visited: [...R.visited] });
}

function isCodeTouched(q, a) {
  return Object.entries(a?.codes || {}).some(([lang, code]) => code.trim() && code !== (q.starter?.[lang] ?? ''));
}

function qStatus(q) {
  const a = R.answers[q.id] || {};
  const answered = q.kind === 'mcq' ? a.choice != null : Boolean(a.eval) || isCodeTouched(q, a);
  if (a.review) return answered ? 'review-answered' : 'review';
  if (answered) return 'answered';
  return R.visited.has(q.id) ? 'unanswered' : 'unvisited';
}
const isAnswered = (s) => s === 'answered' || s === 'review-answered';

const STATUS_LABEL = {
  unvisited: 'Not visited',
  unanswered: 'Not answered',
  answered: 'Answered',
  review: 'Marked for review',
  'review-answered': 'Answered & marked for review',
};

function renderNav() {
  const answered = R.questions.filter((q) => isAnswered(qStatus(q))).length;
  let html = `<div class="hp-qnav-count"><b>${answered}/${R.questions.length}</b>answered</div>`;
  for (const sec of R.sections) {
    if (R.sections.length > 1) html += `<div class="hp-qsec" title="${esc(sec)}">${esc(sec)}</div>`;
    R.questions.forEach((q, i) => {
      if (q.section !== sec) return;
      const s = qStatus(q);
      const review = R.answers[q.id]?.review;
      html += `
        <div class="hp-qitem s-${s} ${i === R.idx ? 'current' : ''}" data-goto="${i}" role="button" tabindex="0" title="Question ${i + 1}: ${STATUS_LABEL[s]}">
          <span class="n">${i + 1}</span>
          <button class="star ${review ? 'on' : ''}" data-star="${i}" aria-label="${review ? 'Unmark' : 'Mark'} question ${i + 1} for review">${review ? '★' : '☆'}</button>
        </div>`;
    });
  }
  $('#qnav').innerHTML = html;
  $('#prevQ').disabled = R.idx === 0;
  $('#nextQ').disabled = R.idx === R.questions.length - 1;
}

function showQuestion(i) {
  if (i < 0 || i >= R.questions.length) return;
  flushCodeSave();
  disposeEditor();
  R.idx = i;
  const q = R.questions[i];
  R.visited.add(q.id);
  persistRunState();
  renderNav();
  $('.hp-qitem.current')?.scrollIntoView({ block: 'nearest' });

  const pane = $('#qpane');
  pane.onclick = null;
  pane.innerHTML = q.kind === 'mcq' ? mcqHTML(q, i) : codingHTML(q, i);
  if (q.kind === 'mcq') bindMcq(q);
  else bindCoding(q);
}

function qHeader(q, i) {
  return `
    <div class="hp-qhead">
      <span>QUESTION:<b>${i + 1}</b></span>
      <span>GROUP:<b>${esc(q.section)}</b></span>
      <span>SECTION:<b>${q.kind === 'mcq' ? 'Multiple Choice' : 'Coding'}</b></span>
      <span>Mark(s): ${fmt(q.marks)}${q.kind === 'mcq' && R.test.negative_mark ? ` &nbsp;·&nbsp; Negative: ${fmt(R.test.negative_mark)}` : ''}</span>
    </div>`;
}

function mcqHTML(q, i) {
  const a = R.answers[q.id] || {};
  return `
    ${qHeader(q, i)}
    <div class="hp-split">
      <section class="hp-qcard hp-question"><div class="q-text">${rich(q.text)}</div></section>
      <section class="hp-qcard hp-answer">
        <div class="hp-answer-head">Choose the correct option</div>
        <div class="hp-options" role="radiogroup">
          ${q.options.map((o, k) => `
            <button type="button" class="hp-option ${a.choice === k ? 'selected' : ''}" data-choice="${k}" role="radio" aria-checked="${a.choice === k}">
              <span class="radio"></span><span class="key">${LETTERS[k]}.</span><span>${esc(o)}</span>
            </button>`).join('')}
        </div>
        <div class="hp-answer-foot">
          <button class="hp-text-btn" data-act="clear" ${a.choice == null ? 'disabled' : ''}>Clear response</button>
          <button class="hp-text-btn" data-act="review">${a.review ? '★ Unmark review' : '☆ Mark for review'}</button>
        </div>
      </section>
    </div>`;
}

function bindMcq(q) {
  const pane = $('#qpane');
  pane.onclick = (e) => {
    const opt = e.target.closest('[data-choice]');
    if (opt) {
      const choice = Number(opt.dataset.choice);
      setAnswer(q, { choice });
      $$('.hp-option', pane).forEach((el) => {
        const on = Number(el.dataset.choice) === choice;
        el.classList.toggle('selected', on);
        el.setAttribute('aria-checked', on);
      });
      $('[data-act=clear]', pane).disabled = false;
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'clear') { setAnswer(q, { choice: null }); showQuestion(R.idx); }
    if (act === 'review') { setAnswer(q, { review: !R.answers[q.id]?.review }); showQuestion(R.idx); }
  };
}

// Saves are retried a few times so a flaky connection doesn't lose answers.
async function saveAnswer(body, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      return await api(`/attempts/${R.id}/answer`, { method: 'PUT', body });
    } catch (err) {
      if (err.status === 409) { endRunner(err.message); throw err; }
      if (i >= tries - 1 || (err.status && err.status < 500)) throw err;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
}

function setAnswer(q, patch) {
  R.answers[q.id] = { ...R.answers[q.id], ...patch };
  renderNav();
  saveAnswer({ qid: q.id, ...patch }).catch((err) => {
    if (err.status !== 409) toast(`Could not save your answer: ${err.message}`, 'error');
  });
}

// ---- coding question

const curLang = (q) => {
  const a = R.answers[q.id];
  if (a?.lang && state.languages.some((l) => l.id === a.lang)) return a.lang;
  return state.languages.find((l) => q.starter?.[l.id])?.id || state.languages[0]?.id;
};
const codeFor = (q, lang) => R.answers[q.id]?.codes?.[lang] ?? q.starter?.[lang] ?? '';
const langLabel = (id) => state.languages.find((l) => l.id === id)?.label || id;

function codingHTML(q, i) {
  const lang = curLang(q);
  const block = (label, text) => (text ? `<span class="lbl">${label}:</span><div class="prose">${rich(text)}</div>` : '');
  return `
    ${qHeader(q, i)}
    <div class="hp-split ${R.expanded ? 'expanded' : ''}" id="codingSplit">
      <section class="hp-qcard hp-question">
        <h2>${esc(q.title)}</h2>
        <div class="prose">${rich(q.statement)}</div>
        ${block('Input Format', q.input_format)}
        ${block('Output Format', q.output_format)}
        ${block('Constraints', q.constraints)}
        ${q.samples.map((s, k) => `
          <span class="lbl">Sample Input ${k + 1}:</span><pre>${esc(s.input)}</pre>
          <span class="lbl">Sample Output ${k + 1}:</span><pre>${esc(s.output)}</pre>`).join('')}
        <p class="meta-note">${q.hidden_count} hidden test case${q.hidden_count === 1 ? '' : 's'} · Time limit ${q.time_limit_ms / 1000}s per case</p>
      </section>
      <section class="hp-editor">
        <div class="hp-ed-bar">
          <button class="hp-ed-tab" data-edtab="current">Current Code</button>
          <button class="hp-ed-tab" data-edtab="versions">Previous Versions</button>
          <select class="hp-lang" id="langSel" aria-label="Language">
            ${state.languages.map((l) => `<option value="${l.id}" ${l.id === lang ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}
          </select>
          <span class="spacer"></span>
          <span class="save-state" id="saveState"></span>
          <button class="hp-icon" data-act="expand" title="${R.expanded ? 'Show the question' : 'Expand the editor'}">${R.expanded ? '⤡' : '⤢'}</button>
          <button class="hp-icon" data-act="reset" title="Reset to starter code">⟲</button>
        </div>
        <div class="hp-ed-main">
          <div class="editor-host" id="editorHost"><div class="loading">Loading editor…</div></div>
          <div class="hp-versions" id="versions" hidden></div>
        </div>
        <div class="hp-custom" id="customBox" ${R.customOn[q.id] ? '' : 'hidden'}>
          <textarea class="input mono" id="customIn" spellcheck="false" placeholder="Custom input (stdin)">${esc(R.customInput[q.id] ?? q.samples[0]?.input ?? '')}</textarea>
        </div>
        <div class="hp-output" id="output" hidden>
          <div class="hp-output-head"><b>Output</b><span class="spacer"></span><button class="hp-icon" data-act="close-output" title="Close">×</button></div>
          <div class="hp-output-body" id="consoleBody"></div>
        </div>
        <div class="hp-ed-actions">
          <label class="hp-custom-toggle"><input type="checkbox" id="useCustom" ${R.customOn[q.id] ? 'checked' : ''}> Test against custom input</label>
          <span class="spacer"></span>
          <button class="hp-obtn" data-act="run" title="Ctrl/⌘ + Enter">Run Code</button>
          <button class="hp-obtn" data-act="tests">Run Tests</button>
          <button class="hp-pbtn" data-act="evaluate">Submit &amp; Continue Coding</button>
        </div>
      </section>
    </div>`;
}

function bindCoding(q) {
  const pane = $('#qpane');
  mountEditor(q);
  setEdTab(q, R.edTab[q.id] || 'current');
  renderOutput(q);
  setSaveState(R.answers[q.id]?.codes ? 'Saved' : '');

  $('#langSel').addEventListener('change', (e) => {
    if (!R.editor) return;
    flushCodeSave();
    const lang = e.target.value;
    R.answers[q.id] = { ...R.answers[q.id], lang };
    R.editor.setLanguage(lang);
    R.editor.setValue(codeFor(q, lang)); // triggers a save with the new language
  });
  $('#useCustom').addEventListener('change', (e) => {
    R.customOn[q.id] = e.target.checked;
    $('#customBox').hidden = !e.target.checked;
  });
  $('#customIn').addEventListener('input', (e) => { R.customInput[q.id] = e.target.value; });

  pane.onclick = async (e) => {
    const tab = e.target.closest('[data-edtab]');
    if (tab) return setEdTab(q, tab.dataset.edtab);
    const load = e.target.closest('[data-load]');
    if (load) return loadVersion(q, Number(load.dataset.load));
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'run') runCode(q, 'run');
    if (act === 'tests') runCode(q, 'tests');
    if (act === 'evaluate') evaluateCode(q);
    if (act === 'close-output') { R.outputs[q.id] = null; renderOutput(q); }
    if (act === 'expand') {
      R.expanded = !R.expanded;
      $('#codingSplit').classList.toggle('expanded', R.expanded);
      const b = e.target.closest('[data-act]');
      b.textContent = R.expanded ? '⤡' : '⤢';
      b.title = R.expanded ? 'Show the question' : 'Expand the editor';
    }
    if (act === 'reset' && R.editor) {
      const ok = await confirmModal('Reset code?', 'This replaces your code in this language with the starter template.', 'Reset');
      if (ok && R.editor) R.editor.setValue(q.starter?.[curLang(q)] ?? '');
    }
  };
}

function setEdTab(q, tab) {
  R.edTab[q.id] = tab;
  $$('[data-edtab]').forEach((b) => b.classList.toggle('active', b.dataset.edtab === tab));
  const panel = $('#versions');
  panel.hidden = tab !== 'versions';
  if (tab !== 'versions') return;
  const versions = R.answers[q.id]?.versions || [];
  panel.innerHTML = versions.length
    ? versions.map((v, k) => `
        <div class="hp-version">
          <div>
            <b>Version ${versions.length - k}</b>
            <span class="small muted">${esc(langLabel(v.lang))} · ${new Date(v.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ${v.passed}/${v.total} hidden test cases passed</span>
          </div>
          <button class="hp-obtn" data-load="${k}">Load</button>
        </div>`).join('')
    : '<p class="muted">No previous versions yet. A version is saved each time you click <b>Submit &amp; Continue Coding</b>.</p>';
}

async function loadVersion(q, k) {
  const v = R.answers[q.id]?.versions?.[k];
  if (!v || !R.editor) return;
  if (!(await confirmModal('Load this version?', 'Your current code in that language will be replaced with this version.', 'Load version', 'btn-primary'))) return;
  if (!R.editor) return;
  flushCodeSave();
  R.answers[q.id] = { ...R.answers[q.id], lang: v.lang };
  $('#langSel').value = v.lang;
  R.editor.setLanguage(v.lang);
  R.editor.setValue(v.code);
  setEdTab(q, 'current');
}

async function mountEditor(q) {
  const token = ++R.editorToken;
  const monaco = await loadMonaco();
  const host = $('#editorHost');
  if (token !== R.editorToken || !host || R.closed) return;
  const lang = curLang(q);
  R.editor = monaco ? createMonaco(monaco, host, codeFor(q, lang), lang) : createTextarea(host, codeFor(q, lang));
  R.editor.onChange(() => scheduleSave(q));
  R.editor.onRun(() => runCode(q, 'run'));
}

function disposeEditor() {
  R.editorToken++;
  if (R.editor) { R.editor.dispose(); R.editor = null; }
}

function setSaveState(text) {
  const el = $('#saveState');
  if (el) el.textContent = text;
}

function scheduleSave(q) {
  if (!R.editor) return;
  const lang = curLang(q);
  const code = R.editor.getValue();
  const a = (R.answers[q.id] = { ...R.answers[q.id], lang });
  a.codes = { ...a.codes, [lang]: code };
  R.pendingSave = { qid: q.id, lang, code };
  setSaveState('Unsaved changes');
  clearTimeout(R.saveTimer);
  R.saveTimer = setTimeout(flushCodeSave, 1200);
}

function flushCodeSave() {
  clearTimeout(R.saveTimer);
  const body = R.pendingSave;
  if (!body) return Promise.resolve();
  R.pendingSave = null;
  setSaveState('Saving…');
  return saveAnswer(body)
    .then(() => { if (R.questions[R.idx]?.id === body.qid) setSaveState('Saved'); renderNav(); })
    .catch((err) => { if (err.status !== 409) { setSaveState('Not saved, retrying on next change'); R.pendingSave ??= body; } });
}

function setRunButtons(disabled) {
  $$('[data-act=run], [data-act=tests], [data-act=evaluate]').forEach((b) => { b.disabled = disabled; });
}

const normalizeOut = (s) => String(s).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();

// mode "run": one input (custom, or sample 1); mode "tests": every sample case.
async function runCode(q, mode) {
  if (!R.editor || R.busy) return;
  const custom = mode === 'run' && R.customOn[q.id];
  R.busy = true;
  setRunButtons(true);
  R.outputs[q.id] = { loading: mode === 'tests' ? 'Running sample test cases…' : 'Running your code…' };
  renderOutput(q);
  await flushCodeSave();
  try {
    const body = { qid: q.id, lang: curLang(q), code: R.editor.getValue() };
    if (mode === 'run') body.custom_input = custom ? (R.customInput[q.id] ?? q.samples[0]?.input ?? '') : (q.samples[0]?.input ?? '');
    const r = await api(`/attempts/${R.id}/run`, { method: 'POST', body });
    if (mode === 'run' && !custom && q.samples[0] && r.results[0]?.verdict === 'Executed') {
      // Judge "Run Code" on sample 1 against its expected output.
      const res = r.results[0];
      res.expected = q.samples[0].output;
      res.verdict = normalizeOut(res.stdout) === normalizeOut(res.expected) ? 'Accepted' : 'Wrong Answer';
      res.label = 'Sample 1';
    }
    R.outputs[q.id] = { kind: mode, ...r };
  } catch (err) {
    if (err.status === 409) return endRunner(err.message);
    R.outputs[q.id] = { error: err.message };
  } finally {
    R.busy = false;
    setRunButtons(false);
  }
  if (R.questions[R.idx].id === q.id) renderOutput(q);
}

async function evaluateCode(q) {
  if (!R.editor || R.busy) return;
  R.busy = true;
  setRunButtons(true);
  R.outputs[q.id] = { loading: 'Evaluating against hidden test cases…' };
  renderOutput(q);
  await flushCodeSave();
  try {
    const r = await api(`/attempts/${R.id}/evaluate`, { method: 'POST', body: { qid: q.id, lang: curLang(q), code: R.editor.getValue() } });
    R.answers[q.id] = { ...R.answers[q.id], eval: r.eval, versions: r.versions };
    R.outputs[q.id] = { kind: 'eval', ...r };
    renderNav();
    if (R.edTab[q.id] === 'versions') setEdTab(q, 'versions');
  } catch (err) {
    if (err.status === 409) return endRunner(err.message);
    R.outputs[q.id] = { error: err.message };
  } finally {
    R.busy = false;
    setRunButtons(false);
  }
  if (R.questions[R.idx].id === q.id) renderOutput(q);
}

const verdictClass = (v) => (v === 'Accepted' || v === 'Executed' ? 'verdict-ok' : 'verdict-bad');

function caseHTML(r, k, open) {
  const label = r.label || (r.expected == null ? 'Output' : `Sample ${k + 1}`);
  return `
    <details class="case" ${open ? 'open' : ''}>
      <summary><span>${label}</span><span class="${verdictClass(r.verdict)}">${esc(r.verdict)}</span><span class="spacer"></span><span class="small faint">${r.timeMs} ms</span></summary>
      <div class="case-body">
        <div class="io"><span>Input</span><pre>${esc(r.input) || '<span class="faint">(empty)</span>'}</pre></div>
        <div class="io"><span>Your output</span><pre>${esc(r.stdout) || '<span class="faint">(no output)</span>'}</pre></div>
        ${r.expected != null ? `<div class="io"><span>Expected output</span><pre>${esc(r.expected)}</pre></div>` : ''}
        ${r.stderr ? `<div class="io"><span>Error output</span><pre class="err">${esc(r.stderr)}</pre></div>` : ''}
      </div>
    </details>`;
}

function evalHTML(ev, score, marks) {
  const ratio = ev.total ? ev.passed / ev.total : 0;
  const color = ratio === 1 ? 'var(--ok)' : ratio > 0 ? 'var(--warn)' : 'var(--bad)';
  return `
    ${ev.compile_error ? `<div class="compile-box"><h4>Compilation error</h4><pre>${esc(ev.compile_error)}</pre></div>` : ''}
    <div class="eval-summary">
      <div><div class="big" style="color:${color}">${ev.passed}/${ev.total}</div><div class="small muted">hidden test cases passed</div></div>
      <div class="bar"><span style="width:${ratio * 100}%;background:${color}"></span></div>
      ${score != null ? `<div style="text-align:right"><div class="big">${fmt(score)}</div><div class="small muted">of ${fmt(marks)} marks</div></div>` : ''}
    </div>
    <div class="verdict-chips">${ev.verdicts.map((v, k) => `<span class="badge ${v === 'Accepted' ? 'ok' : 'bad'}" title="${esc(v)}">#${k + 1} ${v === 'Accepted' ? '✓' : esc(v)}</span>`).join('')}</div>
    <p class="small muted">Saved as a version. You can keep coding; your latest code is graded when the test ends.</p>`;
}

function renderOutput(q) {
  const panel = $('#output');
  const body = $('#consoleBody');
  if (!panel || !body) return;
  const out = R.outputs[q.id];
  panel.hidden = !out;
  if (!out) return;
  if (out.loading) body.innerHTML = `<div class="running"><span class="spinner sm"></span>${esc(out.loading)}</div>`;
  else if (out.error) body.innerHTML = `<div class="compile-box"><pre>${esc(out.error)}</pre></div>`;
  else if (out.compile_error) body.innerHTML = `<div class="compile-box"><h4>Compilation error</h4><pre>${esc(out.compile_error)}</pre></div>`;
  else if (out.kind === 'eval') body.innerHTML = evalHTML(out.eval, out.score, out.marks);
  else if (out.kind === 'tests') {
    const passed = out.results.filter((r) => r.verdict === 'Accepted').length;
    body.innerHTML = `<div class="small ${passed === out.results.length ? 'verdict-ok' : 'verdict-bad'}" style="font-weight:600">${passed}/${out.results.length} sample test cases passed</div>
      ${out.results.map((r, k) => caseHTML(r, k, r.verdict !== 'Accepted')).join('')}`;
  } else body.innerHTML = caseHTML(out.results[0], 0, true);
}

// ---- timer, proctoring, submission

function startTimer() {
  const tick = () => {
    if (R.closed) return;
    const left = R.deadline - (Date.now() + R.offset);
    const timer = $('#timer');
    $('#clock').textContent = hms(left);
    timer.classList.toggle('warn', left < 5 * 60_000 && left >= 60_000);
    timer.classList.toggle('danger', left < 60_000);
    if (left <= 0) autoSubmit();
  };
  tick();
  R.timer = setInterval(tick, 500);
}

async function autoSubmit() {
  if (R.ending) return;
  R.ending = true;
  await flushCodeSave().catch(() => {});
  await api(`/attempts/${R.id}/submit`, { method: 'POST' }).catch(() => {});
  endRunner('Time is up. Your test has been submitted.');
}

function renderViolations() {
  const el = $('#vio');
  if (!el) return;
  el.classList.toggle('has', R.violations > 0);
  el.innerHTML = `<span class="dot"></span>${R.violations ? `Violations ${R.violations}${R.maxViolations ? `/${R.maxViolations}` : ''}` : 'Proctored'}`;
}

function setupProctoring() {
  const on = (target, type, fn) => {
    target.addEventListener(type, fn);
    R.listeners.push(() => target.removeEventListener(type, fn));
  };
  on(window, 'beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; });
  on(document, 'contextmenu', (e) => { if (!e.target.closest?.('.editor-host, textarea')) e.preventDefault(); });
  on(document, 'copy', (e) => { if (!e.target.closest?.('.editor-host, textarea')) e.preventDefault(); });
  if (!R.proctoring) return;

  setupCamera();
  setupScreen();
  on(document, 'visibilitychange', () => { if (document.hidden) flag('tab_switch'); });
  on(window, 'blur', () => flag('window_blur'));
  if (document.fullscreenEnabled) {
    on(document, 'fullscreenchange', () => {
      if (document.fullscreenElement) { $('#fsOverlay').hidden = true; return; }
      $('#fsOverlay').hidden = false;
      flag('fullscreen_exit');
    });
    if (!document.fullscreenElement) $('#fsOverlay').hidden = false;
  }
}

// Keeps a source (camera or screen share) alive for the whole test. Failing to
// get it at the start (e.g. after a reload) only blocks the test; losing a
// working one is a violation.
function watchSource({ overlayId, badgeId, live, start, error, labels, violation, gesture }) {
  const overlay = $(`#${overlayId}`);
  const badge = $(`#${badgeId}`);
  let wasLive = false;
  const check = () => {
    if (R.closed) return;
    const ok = live();
    badge.classList.toggle('off', !ok);
    badge.lastChild.textContent = ok ? labels[0] : labels[1];
    if (ok) { wasLive = true; overlay.hidden = true; return; }
    overlay.hidden = false;
    if (wasLive) { wasLive = false; flag(violation); }
  };
  const attach = (promise) => promise
    .then((stream) => {
      if (R.closed) return;
      stream.getVideoTracks().forEach((t) => t.addEventListener('ended', check));
      $('[data-error]', overlay).textContent = '';
      check();
      return stream;
    })
    .catch((err) => {
      if (R.closed) return;
      $('[data-error]', overlay).textContent = error(err);
      check();
    });
  $('[data-retry]', overlay).addEventListener('click', () => {
    R.picking = true; // the browser's picker steals focus; don't count that as leaving
    const p = start();
    gesture?.();
    attach(p).finally(() => setTimeout(() => { R.picking = false; }, 1000));
  });
  const timer = setInterval(check, 2000);
  R.listeners.push(() => clearInterval(timer));
  return attach;
}

function setupCamera() {
  const attach = watchSource({
    overlayId: 'camOverlay',
    badgeId: 'camBadge',
    live: cameraLive,
    start: () => startCamera().then((stream) => { $('#camVideo').srcObject = stream; return stream; }),
    error: cameraError,
    labels: ['Camera on', 'Camera off'],
    violation: 'camera_off',
  });
  attach(startCamera().then((stream) => { $('#camVideo').srcObject = stream; return stream; }));
}

function setupScreen() {
  const attach = watchSource({
    overlayId: 'shareOverlay',
    badgeId: 'shareBadge',
    live: screenLive,
    start: startScreenShare,
    error: shareError,
    labels: ['Screen shared', 'Screen not shared'],
    violation: 'screen_share_stopped',
    gesture: () => { if (document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); },
  });
  // A share from the setup step carries over; after a reload the candidate must share again.
  if (screenLive()) attach(Promise.resolve(screenShare.stream));
  else attach(Promise.reject(Object.assign(new Error('not shared'), { name: 'NotStarted' })));
}

async function flag(type) {
  if (R.closed || R.ending || R.picking) return;
  const t = Date.now();
  if (t - R.lastFlag < 2500) return; // one tab switch fires blur + visibilitychange + fullscreenchange
  R.lastFlag = t;
  try {
    const r = await api(`/attempts/${R.id}/violation`, { method: 'POST', body: { type } });
    R.violations = r.violations;
    renderViolations();
    if (r.submitted) return endRunner('Your test was submitted automatically after repeated proctoring violations.');
    const left = r.max ? r.max - r.violations : null;
    const what = {
      fullscreen_exit: 'you left full screen',
      camera_off: 'your camera turned off',
      screen_share_stopped: 'screen sharing stopped',
    }[type] || 'you left the test window';
    toast(`Warning: ${what}.${left != null ? ` ${left} more violation${left === 1 ? '' : 's'} will submit your test.` : ''}`, 'error');
  } catch (err) {
    if (err.status === 409) endRunner(err.message);
  }
}

function confirmSubmit() {
  const rows = R.sections.map((sec) => {
    const st = R.questions.filter((q) => q.section === sec).map(qStatus);
    return { sec, total: st.length, answered: st.filter(isAnswered).length, review: st.filter((s) => s.startsWith('review')).length };
  });
  const unanswered = rows.reduce((n, r) => n + r.total - r.answered, 0);
  const left = R.deadline - (Date.now() + R.offset);
  modal({
    title: 'End test?',
    body: `
      <p>You have <b>${hms(left)}</b> left. Once you end the test, you can't change your answers.${unanswered ? ` <b style="color:var(--bad)">${unanswered} question${unanswered === 1 ? ' is' : 's are'} unanswered.</b>` : ''}</p>
      <table class="table compact">
        <thead><tr><th>Group</th><th class="num">Answered</th><th class="num">Not answered</th><th class="num">Marked for review</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${esc(r.sec)}</td><td class="num">${r.answered}</td><td class="num">${r.total - r.answered}</td><td class="num">${r.review}</td></tr>`).join('')}</tbody>
      </table>
      <p class="small muted">Coding answers are graded using the latest code in your selected language.</p>`,
    actions: [
      { label: 'Continue test', cls: 'btn-ghost' },
      {
        label: 'End Test',
        cls: 'btn-danger',
        onClick: async ({ close, btn }) => {
          btn.disabled = true;
          btn.textContent = 'Submitting…';
          R.ending = true;
          await flushCodeSave().catch(() => {});
          try {
            await api(`/attempts/${R.id}/submit`, { method: 'POST' });
          } catch (err) {
            if (err.status !== 409) {
              R.ending = false;
              btn.disabled = false;
              btn.textContent = 'End Test';
              return toast(err.message, 'error');
            }
          }
          close();
          endRunner();
        },
      },
    ],
  });
}

function closeRunner() {
  if (!R || R.closed) return;
  R.closed = true;
  clearInterval(R.timer);
  clearTimeout(R.saveTimer);
  R.listeners.forEach((off) => off());
  stopCamera();
  stopScreenShare();
  disposeEditor();
  $$('.modal-backdrop').forEach((m) => m.remove());
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

function endRunner(message) {
  if (!R || R.closed) return;
  const id = R.id;
  closeRunner();
  teardown = null;
  try { localStorage.removeItem(`ah:run:${id}`); } catch {}
  if (message) toast(message, 'success');
  go(`#/submitted/${id}`);
}

function viewSubmitted(id) {
  app.innerHTML = `
    <div class="hp-page">
      ${sessionTop()}
      <main class="hp-thanks">
        <h1>Thanks for attending the test.</h1>
        <p>It is now safe to close or navigate away from the current window.</p>
        <div class="hp-thanks-actions">
          <a class="btn btn-primary" href="#/result/${id}">View result</a>
          <a class="btn" href="#/dashboard">Back to my tests</a>
        </div>
      </main>
    </div>`;
}

// --------------------------------------------------------------------- results

const REASONS = { manual: 'Submitted by candidate', time_up: 'Auto-submitted when time ran out', violations: 'Auto-submitted after proctoring violations' };

function ring(percent) {
  const r = 48;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  const color = p >= 70 ? 'var(--ok)' : p >= 40 ? 'var(--warn)' : 'var(--bad)';
  return `<div class="ring"><svg width="112" height="112" viewBox="0 0 112 112">
    <circle cx="56" cy="56" r="${r}" fill="none" stroke="#e9edf2" stroke-width="10"/>
    <circle cx="56" cy="56" r="${r}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(c * p) / 100} ${c}"/>
  </svg><div class="pct">${fmt(p)}%</div></div>`;
}

function statusBadge(s) {
  return {
    correct: '<span class="badge ok">Correct</span>',
    wrong: '<span class="badge bad">Incorrect</span>',
    partial: '<span class="badge warn">Partially correct</span>',
    unattempted: '<span class="badge">Not attempted</span>',
  }[s] || '';
}

function reviewItem(q, i, { showCode } = {}) {
  const head = `<div class="review-head"><b>Q${i + 1}</b><span class="tag">${esc(q.section)}</span>${statusBadge(q.status)}<span class="spacer"></span><span class="small"><b>${fmt(q.score)}</b> / ${fmt(q.marks)}</span></div>`;
  if (q.kind === 'mcq') {
    return `<div class="review-item">${head}
      <div class="q-text" style="font-size:14.5px">${rich(q.text)}</div>
      <div class="review-opts">${q.options.map((o, k) => {
        const cls = k === q.answer ? 'correct' : k === q.choice ? 'chosen-wrong' : '';
        const note = k === q.answer && k === q.choice ? 'Your answer ✓' : k === q.answer ? 'Correct answer' : k === q.choice ? 'Your answer' : '';
        return `<div class="review-opt ${cls}"><span class="opt-key">${LETTERS[k]}</span><span>${esc(o)}</span><span class="note">${note}</span></div>`;
      }).join('')}</div>
      ${q.explanation ? `<div class="explain">${esc(q.explanation)}</div>` : ''}
    </div>`;
  }
  return `<div class="review-item">${head}
    <div><b>${esc(q.title)}</b>${q.lang ? ` <span class="faint small">· ${esc(state.languages.find((l) => l.id === q.lang)?.label || q.lang)}</span>` : ''}</div>
    ${q.total ? `<div class="verdict-chips"><span class="small muted" style="margin-right:4px">${q.passed}/${q.total} hidden cases</span>${q.verdicts.map((v, k) => `<span class="badge ${v === 'Accepted' ? 'ok' : 'bad'}">#${k + 1} ${v === 'Accepted' ? '✓' : esc(v)}</span>`).join('')}</div>` : ''}
    ${q.compile_error ? `<div class="compile-box"><h4>Compilation error</h4><pre>${esc(q.compile_error)}</pre></div>` : ''}
    ${showCode && q.code ? `<pre class="code-view">${esc(q.code)}</pre>` : ''}
  </div>`;
}

async function viewResult(id) {
  let timer;
  teardown = () => clearTimeout(timer);
  const load = async () => {
    const r = await api(`/attempts/${id}/result`);
    if (r.status === 'in_progress') {
      app.innerHTML = shell(`<div class="card center-card"><h2>This test is still in progress</h2><p class="muted">Return to the test to continue answering.</p><a class="btn btn-primary" href="#/test/${r.test_id}">Back to test</a></div>`, 'dashboard');
      return bindShell();
    }
    if (r.status !== 'submitted') {
      app.innerHTML = shell(`<div class="card center-card"><div class="spinner"></div><h2>Evaluating your submission</h2><p class="muted">We're running your code against the hidden test cases. This usually takes a few seconds.</p></div>`, 'dashboard');
      bindShell();
      timer = setTimeout(() => load().catch(() => {}), 1500);
      return;
    }
    renderResult(r);
  };
  await load();
}

function renderResult(r) {
  const head = `
    <div class="page-head"><div>
      <a class="back" href="#/dashboard">← My tests</a>
      <h1>${esc(r.test.title)}</h1>
      <p class="muted">Submitted ${when(r.submitted_at)} · ${esc(REASONS[r.submit_reason] || 'Submitted')}</p>
    </div></div>`;

  if (!r.show_details) {
    app.innerHTML = shell(`${head}
      <div class="card center-card"><div class="fs-icon" style="background:var(--ok-soft);color:var(--ok)">✓</div>
      <h2>Your responses have been recorded</h2><p class="muted">Results for this assessment will be shared by the recruiting team.</p>
      <a class="btn" href="#/dashboard">Back to my tests</a></div>`, 'dashboard');
    return bindShell();
  }

  const p = pct(r.score, r.max_score);
  const attempted = r.questions.filter((q) => q.status !== 'unattempted').length;
  const correct = r.questions.filter((q) => q.status === 'correct').length;
  app.innerHTML = shell(`${head}
    <div class="result-top">
      <section class="card score-card">
        ${ring(p)}
        <div style="display:grid;gap:4px">
          <span class="muted small">Your score</span>
          <div class="score-big">${fmt(r.score)}<span> / ${fmt(r.max_score)}</span></div>
          <span class="muted small">${r.test.negative_mark ? `Includes −${fmt(r.test.negative_mark)} per wrong MCQ` : 'No negative marking'}</span>
        </div>
      </section>
      <section class="card stats">
        <div class="stat"><span class="v">${duration(r.submitted_at - r.started_at)}</span><span class="k">Time taken</span></div>
        <div class="stat"><span class="v">${attempted}/${r.questions.length}</span><span class="k">Attempted</span></div>
        <div class="stat"><span class="v">${correct}</span><span class="k">Fully correct</span></div>
        <div class="stat"><span class="v">${r.violations}</span><span class="k">Proctoring violations</span></div>
      </section>
    </div>
    <section class="card">
      <div class="card-head"><h3>Section-wise performance</h3></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Section</th><th class="num">Attempted</th><th class="num">Correct</th><th class="num">Score</th><th style="width:30%"></th></tr></thead>
        <tbody>${r.sections.map((s) => `<tr>
          <td><b>${esc(s.name)}</b></td><td class="num">${s.attempted}/${s.total}</td><td class="num">${s.correct}</td>
          <td class="num"><b>${fmt(s.score)}</b> / ${fmt(s.max)}</td>
          <td><div class="bar"><span style="width:${Math.max(0, pct(s.score, s.max))}%"></span></div></td></tr>`).join('')}</tbody>
      </table></div>
    </section>
    <section class="card">
      <div class="card-head"><h3>Answer review</h3></div>
      <div class="review-list">${r.questions.map((q, i) => reviewItem(q, i)).join('')}</div>
    </section>`, 'dashboard');
  bindShell();
}

// ---------------------------------------------------------------------- admin

async function viewAdmin() {
  const tests = await api('/admin/tests');
  app.innerHTML = shell(`
    <div class="page-head">
      <div><h1>Tests</h1><p class="muted">Create assessments, add aptitude and coding questions, and review candidate results.</p></div>
      <button class="btn btn-primary" id="newTest">+ New test</button>
    </div>
    <section class="card">
      ${tests.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>Test</th><th>Status</th><th class="num">Questions</th><th class="num">Marks</th><th class="num">Duration</th><th class="num">Attempts</th><th></th></tr></thead>
        <tbody>${tests.map((t) => `<tr>
          <td><a href="#/admin/test/${t.id}"><b>${esc(t.title)}</b></a><div class="small faint">${t.sections.map((s) => esc(s.name)).join(' · ') || 'No questions yet'}</div></td>
          <td>${t.published ? '<span class="badge ok">Published</span>' : '<span class="badge">Draft</span>'}</td>
          <td class="num">${t.question_count}</td><td class="num">${fmt(t.total_marks)}</td><td class="num">${t.duration_min} min</td>
          <td class="num">${t.submitted}${t.attempts > t.submitted ? ` <span class="faint">(+${t.attempts - t.submitted} live)</span>` : ''}</td>
          <td class="num nowrap"><a class="btn btn-sm btn-ghost" href="#/admin/test/${t.id}">Edit</a> <a class="btn btn-sm" href="#/admin/test/${t.id}/results">Results</a></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty">No tests yet. Create your first assessment.</div>'}
    </section>`, 'admin');
  bindShell();

  $('#newTest').addEventListener('click', () => modal({
    title: 'New test',
    body: `
      <div class="field"><label>Title</label><input class="input" name="title" placeholder="e.g. Campus Drive — Round 1"></div>
      <div class="field"><label>Duration (minutes)</label><input class="input" name="duration_min" type="number" min="1" value="60"></div>`,
    actions: [
      { label: 'Cancel', cls: 'btn-ghost' },
      {
        label: 'Create test',
        cls: 'btn-primary',
        onClick: async ({ el, close }) => {
          try {
            const r = await api('/admin/tests', { method: 'POST', body: { title: $('[name=title]', el).value, duration_min: Number($('[name=duration_min]', el).value) } });
            close();
            go(`#/admin/test/${r.id}`);
          } catch (err) { toast(err.message, 'error'); }
        },
      },
    ],
  }));
}

async function viewAdminTest(id) {
  const { test: t, questions, languages } = await api(`/admin/tests/${id}`);
  const sections = [...new Set(questions.map((q) => q.section))];
  const excerpt = (q) => (q.kind === 'mcq' ? q.data.text : q.data.title);

  app.innerHTML = shell(`
    <div class="page-head">
      <div><a class="back" href="#/admin">← All tests</a><h1>${esc(t.title)}</h1>
        <p class="muted">${t.question_count} questions · ${fmt(t.total_marks)} marks · ${t.published ? '<span class="badge ok">Published</span>' : '<span class="badge">Draft</span>'}</p></div>
      <a class="btn" href="#/admin/test/${t.id}/results">View results</a>
      <button class="btn btn-ghost" id="delTest" style="color:var(--bad)">Delete</button>
    </div>
    <section class="card">
      <div class="card-head"><h3 style="flex:1">Settings</h3><button class="btn btn-primary btn-sm" id="saveSettings">Save settings</button></div>
      <form class="card-pad form-grid" id="settings" onsubmit="return false">
        <div class="field span-all"><label>Title</label><input class="input" name="title" value="${esc(t.title)}"></div>
        <div class="field span-all"><label>Description</label><textarea class="input" name="description" rows="2">${esc(t.description)}</textarea></div>
        <div class="field"><label>Duration (minutes)</label><input class="input" name="duration_min" type="number" min="1" max="600" value="${t.duration_min}"></div>
        <div class="field"><label>Negative mark per wrong MCQ</label><input class="input" name="negative_mark" type="number" min="0" step="0.05" value="${t.negative_mark}"></div>
        <div class="field"><label>Auto-submit after violations</label><input class="input" name="max_violations" type="number" min="0" value="${t.max_violations}"><span class="hint">0 = never auto-submit</span></div>
        <div class="field span-all switches">
          <label class="check"><input type="checkbox" name="proctoring" ${t.proctoring ? 'checked' : ''}> Proctoring (full screen + tab-switch detection)</label>
          <label class="check"><input type="checkbox" name="show_results" ${t.show_results ? 'checked' : ''}> Show score & answers to candidates</label>
          <label class="check"><input type="checkbox" name="published" ${t.published ? 'checked' : ''}> Published (visible to candidates)</label>
        </div>
      </form>
    </section>
    <section class="card">
      <div class="card-head"><h3 style="flex:1">Questions</h3>
        <button class="btn btn-sm" data-add="mcq">+ Multiple choice</button>
        <button class="btn btn-sm" data-add="coding">+ Coding problem</button>
      </div>
      <div class="q-list">
        ${questions.length ? sections.map((sec) => `
          <div class="q-group-title">${esc(sec)} <span class="faint">${questions.filter((q) => q.section === sec).length}</span></div>
          ${questions.filter((q) => q.section === sec).map((q) => `
            <div class="q-row">
              <span class="pos">#${q.position}</span>
              <span class="badge ${q.kind === 'coding' ? 'review' : 'info'}">${q.kind === 'coding' ? 'Coding' : 'MCQ'}</span>
              <span class="txt">${esc(excerpt(q))}</span>
              <span class="small muted nowrap">${fmt(q.marks)} mark${q.marks === 1 ? '' : 's'}</span>
              <button class="btn btn-sm btn-ghost" data-edit="${q.id}">Edit</button>
              <button class="btn btn-sm btn-ghost" data-del="${q.id}" style="color:var(--bad)">Delete</button>
            </div>`).join('')}`).join('') : '<div class="empty">No questions yet. Add a multiple-choice or coding question.</div>'}
      </div>
    </section>`, 'admin');
  bindShell();

  $('#saveSettings').addEventListener('click', async () => {
    const f = $('#settings');
    try {
      await api(`/admin/tests/${id}`, {
        method: 'PUT',
        body: {
          title: f.title.value,
          description: f.description.value,
          duration_min: Number(f.duration_min.value),
          negative_mark: Number(f.negative_mark.value),
          max_violations: Number(f.max_violations.value),
          proctoring: f.proctoring.checked,
          show_results: f.show_results.checked,
          published: f.published.checked,
        },
      });
      toast('Settings saved', 'success');
      viewAdminTest(id);
    } catch (err) { toast(err.message, 'error'); }
  });

  $('#delTest').addEventListener('click', async () => {
    if (!(await confirmModal('Delete this test?', 'All questions and candidate attempts for this test will be permanently deleted.', 'Delete test'))) return;
    await api(`/admin/tests/${id}`, { method: 'DELETE' });
    toast('Test deleted');
    go('#/admin');
  });

  $('.q-list').parentElement.addEventListener('click', async (e) => {
    const add = e.target.closest('[data-add]')?.dataset.add;
    const editId = e.target.closest('[data-edit]')?.dataset.edit;
    const delId = e.target.closest('[data-del]')?.dataset.del;
    if (add) questionModal({ testId: id, kind: add, sections, languages });
    if (editId) {
      const q = questions.find((x) => x.id === Number(editId));
      questionModal({ testId: id, kind: q.kind, question: q, sections, languages });
    }
    if (delId && (await confirmModal('Delete question?', 'This cannot be undone.', 'Delete'))) {
      await api(`/admin/questions/${delId}`, { method: 'DELETE' });
      viewAdminTest(id);
    }
  });
}

function optionRow(text = '', checked = false) {
  return `<div class="opt-row"><input type="radio" name="correct" ${checked ? 'checked' : ''} title="Correct answer"><input class="input" data-opt value="${esc(text)}" placeholder="Option text"><button type="button" class="icon-btn" data-rm aria-label="Remove">×</button></div>`;
}
function caseRow(c = { input: '', output: '' }) {
  return `<div class="case-row">
    <div><div class="lbl">Input</div><textarea class="input mono" data-in spellcheck="false">${esc(c.input)}</textarea></div>
    <div><div class="lbl">Expected output</div><textarea class="input mono" data-out spellcheck="false">${esc(c.output)}</textarea></div>
    <button type="button" class="icon-btn" data-rm aria-label="Remove">×</button>
  </div>`;
}

function questionModal({ testId, kind, question, sections, languages }) {
  const d = question?.data || {};
  const common = `
    <div class="form-grid">
      <div class="field"><label>Section</label><input class="input" name="section" list="sectionList" value="${esc(question?.section || (kind === 'coding' ? 'Coding' : sections.find((s) => s !== 'Coding') || 'General'))}">
        <datalist id="sectionList">${sections.map((s) => `<option value="${esc(s)}">`).join('')}</datalist></div>
      <div class="field"><label>Marks</label><input class="input" name="marks" type="number" min="0.25" step="0.25" value="${question?.marks ?? (kind === 'coding' ? 10 : 1)}"></div>
      <div class="field"><label>Position</label><input class="input" name="position" type="number" value="${question?.position ?? ''}" placeholder="Auto (end)"></div>
    </div>`;

  const mcqBody = `${common}
    <div class="field"><label>Question</label><textarea class="input" name="text" rows="3">${esc(d.text || '')}</textarea></div>
    <div class="field"><div class="subhead"><span class="label" style="flex:1">Options <span class="faint" style="font-weight:400">· select the correct answer</span></span><button type="button" class="btn btn-sm btn-ghost" data-add-opt>+ Add option</button></div>
      <div class="opt-rows">${(d.options || ['', '', '', '']).map((o, i) => optionRow(o, i === (d.answer ?? 0))).join('')}</div></div>
    <div class="field"><label>Explanation <span class="faint">(shown in the answer review)</span></label><textarea class="input" name="explanation" rows="2">${esc(d.explanation || '')}</textarea></div>`;

  const starters = d.starter || {};
  const codingBody = `${common}
    <div class="form-grid">
      <div class="field" style="grid-column:span 2"><label>Problem title</label><input class="input" name="title" value="${esc(d.title || '')}"></div>
      <div class="field"><label>Time limit per case (ms)</label><input class="input" name="time_limit_ms" type="number" min="250" max="10000" step="250" value="${d.time_limit_ms ?? 2000}"></div>
    </div>
    <div class="field"><label>Statement <span class="faint">(supports \`code\` and **bold**)</span></label><textarea class="input" name="statement" rows="5">${esc(d.statement || '')}</textarea></div>
    <div class="form-grid">
      <div class="field"><label>Input format</label><textarea class="input" name="input_format" rows="3">${esc(d.input_format || '')}</textarea></div>
      <div class="field"><label>Output format</label><textarea class="input" name="output_format" rows="3">${esc(d.output_format || '')}</textarea></div>
      <div class="field"><label>Constraints</label><textarea class="input" name="constraints" rows="3">${esc(d.constraints || '')}</textarea></div>
    </div>
    <div class="field"><div class="subhead"><h4>Sample cases <span class="faint" style="font-weight:400">· visible to candidates</span></h4><button type="button" class="btn btn-sm btn-ghost" data-add-case="samples">+ Add</button></div>
      <div class="case-rows" data-cases="samples">${(d.samples?.length ? d.samples : [undefined]).map(caseRow).join('')}</div></div>
    <div class="field"><div class="subhead"><h4>Hidden cases <span class="faint" style="font-weight:400">· used for scoring</span></h4><button type="button" class="btn btn-sm btn-ghost" data-add-case="hidden">+ Add</button></div>
      <div class="case-rows" data-cases="hidden">${(d.hidden || []).map(caseRow).join('')}</div></div>
    <div class="field"><div class="subhead"><h4>Starter code</h4>
      <select class="select" style="width:auto;height:30px" id="starterLang">${languages.map((l) => `<option value="${l.id}">${esc(l.label)}</option>`).join('')}</select></div>
      ${languages.map((l, i) => `<textarea class="input mono ${i ? 'hidden' : ''}" rows="10" spellcheck="false" data-starter="${l.id}" placeholder="Optional starter template for ${esc(l.label)}">${esc(starters[l.id] || '')}</textarea>`).join('')}
    </div>`;

  modal({
    title: `${question ? 'Edit' : 'New'} ${kind === 'coding' ? 'coding problem' : 'multiple-choice question'}`,
    body: kind === 'coding' ? codingBody : mcqBody,
    wide: true,
    dismissible: false,
    onMount(el) {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-rm]')) e.target.closest('.opt-row, .case-row').remove();
        if (e.target.closest('[data-add-opt]')) $('.opt-rows', el).insertAdjacentHTML('beforeend', optionRow());
        const which = e.target.closest('[data-add-case]')?.dataset.addCase;
        if (which) $(`[data-cases=${which}]`, el).insertAdjacentHTML('beforeend', caseRow());
      });
      $('#starterLang', el)?.addEventListener('change', (e) => {
        $$('[data-starter]', el).forEach((ta) => ta.classList.toggle('hidden', ta.dataset.starter !== e.target.value));
      });
    },
    actions: [
      { label: 'Cancel', cls: 'btn-ghost' },
      {
        label: question ? 'Save changes' : 'Add question',
        cls: 'btn-primary',
        onClick: async ({ el, close, btn }) => {
          const val = (name) => $(`[name=${name}]`, el)?.value ?? '';
          const body = { kind, section: val('section'), marks: Number(val('marks')), position: val('position') === '' ? 0 : Number(val('position')) };
          if (kind === 'mcq') {
            const rows = $$('.opt-row', el);
            body.data = {
              text: val('text'),
              options: rows.map((r) => $('[data-opt]', r).value),
              answer: rows.findIndex((r) => $('input[type=radio]', r).checked),
              explanation: val('explanation'),
            };
          } else {
            const readCases = (which) => $$(`[data-cases=${which}] .case-row`, el).map((r) => ({ input: $('[data-in]', r).value, output: $('[data-out]', r).value }));
            body.data = {
              title: val('title'),
              statement: val('statement'),
              input_format: val('input_format'),
              output_format: val('output_format'),
              constraints: val('constraints'),
              time_limit_ms: Number(val('time_limit_ms')),
              samples: readCases('samples'),
              hidden: readCases('hidden'),
              starter: Object.fromEntries($$('[data-starter]', el).map((ta) => [ta.dataset.starter, ta.value])),
            };
          }
          btn.disabled = true;
          try {
            if (question) await api(`/admin/questions/${question.id}`, { method: 'PUT', body });
            else await api(`/admin/tests/${testId}/questions`, { method: 'POST', body });
            close();
            toast(question ? 'Question updated' : 'Question added', 'success');
            viewAdminTest(testId);
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
}

async function viewAdminResults(id) {
  const { test: t, attempts } = await api(`/admin/tests/${id}/attempts`);
  const done = attempts.filter((a) => a.status === 'submitted');
  const avg = done.length ? done.reduce((s, a) => s + pct(a.score, a.max_score), 0) / done.length : 0;
  const top = done.length ? Math.max(...done.map((a) => a.score)) : null;

  app.innerHTML = shell(`
    <div class="page-head">
      <div><a class="back" href="#/admin/test/${t.id}">← ${esc(t.title)}</a><h1>Results</h1></div>
      <button class="btn" id="exportCsv">Export CSV</button>
    </div>
    <div class="stat-row">
      <div class="stat"><span class="v">${attempts.length}</span><span class="k">Candidates started</span></div>
      <div class="stat"><span class="v">${done.length}</span><span class="k">Submitted</span></div>
      <div class="stat"><span class="v">${done.length ? `${fmt(Math.round(avg * 10) / 10)}%` : '–'}</span><span class="k">Average score</span></div>
      <div class="stat"><span class="v">${top != null ? `${fmt(top)} / ${fmt(t.total_marks)}` : '–'}</span><span class="k">Top score</span></div>
    </div>
    <section class="card">
      ${attempts.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>#</th><th>Candidate</th><th>Status</th><th class="num">Score</th>${t.sections.map((s) => `<th class="num">${esc(s.name)}</th>`).join('')}<th class="num">Violations</th><th>Submitted</th><th></th></tr></thead>
        <tbody>${attempts.map((a, i) => `<tr class="row-link" data-open="${a.id}">
          <td class="faint">${a.status === 'submitted' ? i + 1 : ''}</td>
          <td><b>${esc(a.name)}</b><div class="small faint">${esc(a.email)}${a.college ? ` · ${esc(a.college)}` : ''}</div></td>
          <td>${a.status === 'submitted' ? `<span class="badge ok">Submitted</span>${a.submit_reason === 'violations' ? ' <span class="badge bad">Violations</span>' : a.submit_reason === 'time_up' ? ' <span class="badge warn">Timed out</span>' : ''}` : a.status === 'grading' ? '<span class="badge info">Grading</span>' : '<span class="badge warn">In progress</span>'}</td>
          <td class="num"><b>${fmt(a.score)}</b>${a.max_score ? ` <span class="faint">(${fmt(pct(a.score, a.max_score))}%)</span>` : ''}</td>
          ${t.sections.map((s) => `<td class="num">${fmt(a.sections.find((x) => x.name === s.name)?.score)}</td>`).join('')}
          <td class="num">${a.violations ? `<span class="badge bad">${a.violations}</span>` : '0'}</td>
          <td class="small nowrap">${when(a.submitted_at)}</td>
          <td class="num"><button class="btn btn-sm btn-ghost" data-reset="${a.id}" title="Delete this attempt so the candidate can retake the test">Reset</button></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty">No one has taken this test yet.</div>'}
    </section>`, 'admin');
  bindShell();

  $('#exportCsv').addEventListener('click', async () => {
    const res = await request(`/admin/tests/${t.id}/attempts.csv`).catch((err) => toast(err.message, 'error'));
    if (!res?.ok) return res && toast('Export failed', 'error');
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'results.csv';
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });

  $('.page').addEventListener('click', async (e) => {
    const reset = e.target.closest('[data-reset]');
    if (reset) {
      e.stopPropagation();
      if (await confirmModal('Reset attempt?', "This deletes the candidate's answers and score so they can take the test again.", 'Reset attempt')) {
        await api(`/admin/attempts/${reset.dataset.reset}`, { method: 'DELETE' });
        viewAdminResults(id);
      }
      return;
    }
    const row = e.target.closest('[data-open]');
    if (row) go(`#/admin/attempt/${row.dataset.open}`);
  });
}

const VIOLATION_LABEL = { tab_switch: 'Switched tab', window_blur: 'Left the test window', fullscreen_exit: 'Exited full screen', camera_off: 'Camera turned off or blocked', screen_share_stopped: 'Stopped sharing screen' };

async function viewAdminAttempt(id) {
  const { attempt: a, user, test: t, questions } = await api(`/admin/attempts/${id}`);
  const result = a.result || { sections: [], questions: {} };
  const reviewQs = questions.map((q) => {
    const ans = a.answers[q.id] || {};
    const r = result.questions?.[q.id] || { status: a.status === 'submitted' ? 'unattempted' : '', score: 0 };
    return q.kind === 'mcq'
      ? { ...r, id: q.id, kind: 'mcq', section: q.section, marks: q.marks, text: q.data.text, options: q.data.options, answer: q.data.answer, explanation: q.data.explanation, choice: ans.choice ?? null }
      : { ...r, id: q.id, kind: 'coding', section: q.section, marks: q.marks, title: q.data.title, lang: r.lang || ans.lang, code: ans.codes?.[r.lang || ans.lang] };
  });

  app.innerHTML = shell(`
    <div class="page-head"><div>
      <a class="back" href="#/admin/test/${t.id}/results">← Results: ${esc(t.title)}</a>
      <h1>${esc(user.name)}</h1>
      <p class="muted">${esc(user.email)}${user.college ? ` · ${esc(user.college)}` : ''}</p>
    </div></div>
    <div class="result-top">
      <section class="card score-card">
        ${ring(a.max_score ? pct(a.score, a.max_score) : 0)}
        <div style="display:grid;gap:4px">
          <span class="muted small">${a.status === 'submitted' ? esc(REASONS[a.submit_reason] || 'Submitted') : 'In progress'}</span>
          <div class="score-big">${fmt(a.score)}<span> / ${fmt(a.max_score ?? t.total_marks)}</span></div>
          <span class="muted small">Started ${when(a.started_at)}${a.submitted_at ? ` · took ${duration(a.submitted_at - a.started_at)}` : ''}</span>
        </div>
      </section>
      <section class="card card-pad" style="display:grid;gap:10px;align-content:start">
        <h3>Proctoring log <span class="badge ${a.violations ? 'bad' : 'ok'}">${a.violations} violation${a.violations === 1 ? '' : 's'}</span></h3>
        ${a.violation_log.length ? `<div class="timeline">${a.violation_log.map((v) => `<div><span class="faint nowrap">${new Date(v.at).toLocaleTimeString()}</span><span>${esc(VIOLATION_LABEL[v.type] || v.type)}</span></div>`).join('')}</div>` : '<p class="muted small">No violations recorded.</p>'}
      </section>
    </div>
    ${result.sections.length ? `<section class="card"><div class="card-head"><h3>Sections</h3></div><div class="table-wrap"><table class="table">
      <thead><tr><th>Section</th><th class="num">Attempted</th><th class="num">Correct</th><th class="num">Score</th></tr></thead>
      <tbody>${result.sections.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td class="num">${s.attempted}/${s.total}</td><td class="num">${s.correct}</td><td class="num"><b>${fmt(s.score)}</b> / ${fmt(s.max)}</td></tr>`).join('')}</tbody>
    </table></div></section>` : ''}
    <section class="card"><div class="card-head"><h3>Responses</h3></div>
      <div class="review-list">${reviewQs.map((q, i) => reviewItem(q, i, { showCode: true })).join('')}</div>
    </section>`, 'admin');
  bindShell();
}

// ----------------------------------------------------------------------- boot

(async function boot() {
  // A free-tier API host can take ~a minute to wake up; say so instead of a blank spinner.
  // Each try is capped so a hung connection can't stall the page; the first
  // request already triggers the wake-up, later ones just wait for it.
  const screen = (body) => { app.innerHTML = `<div class="boot"><div style="display:grid;gap:12px;justify-items:center;text-align:center;padding:20px;max-width:440px">${body}</div></div>`; };
  const slow = setTimeout(() => screen('<div class="spinner"></div><p class="muted">Waking up the server. This can take up to a minute on the first visit.</p>'), 3000);
  const giveUpAt = Date.now() + 150_000;
  let reached = false;
  while (!reached) {
    try {
      const r = await api('/me', { timeoutMs: 20_000 });
      state.me = r.user;
      state.languages = r.languages;
      state.demoAdmin = r.demo_admin;
      reached = true;
    } catch (err) {
      if (!err.network) { toast(err.message, 'error'); break; }
      if (Date.now() > giveUpAt) break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  clearTimeout(slow);
  if (!reached && !state.me) {
    screen(`<h2>Can't reach the server</h2><p class="muted">The API at <code>${esc(API_BASE || location.origin)}</code> isn't responding. Try again in a minute.</p><button class="btn btn-primary" onclick="location.reload()">Try again</button>`);
    return;
  }
  window.addEventListener('hashchange', route);
  route();
})();
