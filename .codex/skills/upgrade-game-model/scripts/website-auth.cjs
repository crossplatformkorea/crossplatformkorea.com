// Run by website-auth.sh in the folder of the local site.
const http = require('http'), fs = require('fs'), path = require('path'); const { execSync } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT);
const dist = process.argv[2]; const base = 'http://localhost:5198'; const sleep = (n) => new Promise((r) => setTimeout(r, n));
const read = (q) => new Promise((r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => r(b)); });
const json = (r, x) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(x)); };
const mails = {}; let github = {};
const servers = [
  http.createServer(async (q, r) => { const m = JSON.parse(await read(q)); mails[[m.to].flat()[0]] = m.text.match(/\d{8}/)[0]; json(r, { id: 'x' }); }).listen(5499, '127.0.0.1'),
  http.createServer(async (q, r) => { const u = new URL(q.url, 'http://localhost:5500');
    if (u.pathname.endsWith('/authorize')) { const to = new URL(u.searchParams.get('redirect_uri')); to.searchParams.set('state', u.searchParams.get('state')); to.searchParams.set(...(github.deny ? ['error', 'access_denied'] : ['code', 'c'])); r.writeHead(302, { location: to.href }); return r.end(); }
    if (u.pathname.endsWith('/access_token')) { await read(q); return json(r, { access_token: 't', token_type: 'bearer' }); }
    json(r, u.pathname.endsWith('/emails') ? github.emails : github.user); }).listen(5500, '127.0.0.1'),
  http.createServer((q, r) => { const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' }; let f = path.join(dist, path.posix.normalize('/' + decodeURIComponent(new URL(q.url, base).pathname))); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html'); r.setHeader('content-type', types[path.extname(f)] ?? 'application/octet-stream'); fs.createReadStream(f).pipe(r); }).listen(5198, '127.0.0.1'),
];
const members = () => +execSync('bunx convex run localtest:members').toString();
(async () => {
  const b = await chromium.launch(); const open = []; const start = members(); let failed = 0;
  const check = (name, ok, more = '') => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : more); };
  const step = async (name, f) => { try { await f(); } catch (e) { check(name, false, e.message.split('\n')[0]); } };
  const fresh = async () => { const c = await b.newContext({ locale: 'ko-KR', reducedMotion: 'reduce', serviceWorkers: 'block' }); open.push(c); await c.addInitScript(() => { localStorage.notificationPermissionDismissedAt = String(Date.now()); }); const p = await c.newPage(); p.setDefaultTimeout(40000); return p; };
  // The local server can take seconds per write, and Convex up to 16 s to reconnect.
  const until = async (f) => { for (const t = Date.now(); Date.now() - t < 30000; await sleep(250)) if (await f()) return true; return false; };
  const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
  const name = async (p) => { await p.waitForURL('**/profile'); await p.locator('#profile-displayName').waitFor(); await sleep(800); return p.locator('#profile-displayName').inputValue(); };
  const byGithub = async (id, email, more = {}) => { github = { user: { id, login: 'gh' + id, name: 'GH ' + id }, emails: [{ email, primary: true, verified: true }], ...more }; const p = await fresh(); await p.goto(base + '/sign-in?returnTo=%2Fprofile'); await p.getByRole('button', { name: /GitHub/i }).click(); return p; };
  const byEmail = async (email, code) => { const p = await fresh(); await p.goto(base + '/sign-in?returnTo=%2Fprofile'); await p.getByRole('button', { name: /이메일/ }).click(); await p.locator('#email').fill(email); await p.locator('form button[type=submit]').click(); await p.locator('#code').waitFor(); await p.locator('#code').fill(code ?? mails[email]); await p.locator('form button[type=submit]').click(); return p; };
  await Promise.all([
    step('members of version 1', async () => {
      const got = [await name(await byEmail('ada@example.com'))]; got.push(await name(await byGithub(7001, 'octo@example.com'))); got.push(await name(await byGithub(7002, 'moved-new@example.com'))); got.push(await name(await byEmail('moved-old@example.com')));
      check('members of version 1 keep their account, also with a new GitHub address', got.join() === 'Ada,Octo,Moved,Moved' && members() === start, got);
      const s = Date.now() % 1e6, one = [await name(await byEmail(`a${s}@example.com`)), await name(await byGithub(s, `a${s}@example.com`)), await name(await byGithub(s, `b${s}@example.com`)), await name(await byEmail(`b${s}@example.com`)), await name(await byEmail(`a${s}@example.com`))];
      check('email and GitHub lead to one member', new Set(one).size === 1, one);
      check('an unverified address does not', (await name(await byGithub(s + 1, `a${s}@example.com`, { emails: [{ email: `a${s}@example.com`, primary: true, verified: false }] }))) !== one[0]);
      let p = await byGithub(0, '', { deny: true }); await p.waitForURL('**/sign-in*'); await sleep(1500); check('cancelling on GitHub shows no error', (await p.getByRole('alert').count()) === 0);
      p = await byGithub(0, '', { user: { login: 'x' }, emails: [] }); await p.getByRole('alert').waitFor(); await p.getByRole('button', { name: /이메일/ }).click(); await sleep(300); check('a GitHub failure is shown, and gone on the email form', (await p.getByRole('alert').count()) === 0);
    }),
    step('sessions', async () => {
      let p = await byEmail('new@example.com', '00000000'); await p.getByRole('alert').waitFor(); await p.locator('#code').fill(mails['new@example.com']); await p.locator('form button[type=submit]').click(); check('a wrong code is explained, then the right one works', !!(await name(p)));
      const q = await p.context().newPage(); await q.goto(base + '/profile'); for (let i = 0; i < 3; i++) await Promise.all([p.reload(), q.reload()]); check('two tabs stay signed in', await until(async () => /로그아웃/.test(await text(p)) && /로그아웃/.test(await text(q))));
      const out = () => p.getByRole('button', { name: '로그아웃' }).first().click();
      await p.context().setOffline(true); await out(); check('signing out offline says it failed', await until(async () => /로그아웃하지 못했습니다/.test(await text(p)))); await p.context().setOffline(false);
      await out(); check('signing out ends both tabs, also right after reconnecting', await until(async () => (await q.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('__convexAuth')).length).catch(() => 1)) === 0 && !/로그아웃/.test(await text(p)) && !/로그아웃/.test(await text(q))));
    }),
  ]);
  await b.close(); servers.forEach((s) => s.close()); process.exit(failed ? 1 : 0);
})();
