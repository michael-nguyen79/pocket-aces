import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.env.GAME_BASE_PATH;
assert.match(base ?? '', /^\/releases\/[^/]+\/$/, 'Set GAME_BASE_PATH to the base used to build dist/');
const privateBuild = process.env.INCLUDE_PACKS === '1';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname.startsWith(base)) {
    const file = join(dist, pathname.slice(base.length));
    const body = await readFile(file).catch(() => null);
    if (body) {
      res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
      return;
    }
  }
  res.writeHead(404).end();
});

let origin;
let browser;
before(async () => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
});

test('the release serves the full source MIT license', async () => {
  const sourceLicense = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
  const response = await fetch(`${origin}${base}LICENSE.txt`);
  assert.equal(response.status, 200, 'LICENSE.txt');
  assert.equal(await response.text(), sourceLicense);
});

test('the release serves the artwork author, scope, and CC BY 4.0 license', async () => {
  const response = await fetch(`${origin}${base}ART-NOTICE.txt`);
  assert.equal(response.status, 200, 'ART-NOTICE.txt');
  const notice = await response.text();
  assert.match(notice, /©\s*Anshu Chimala/);
  assert.match(notice, /CC BY 4\.0/);
  assert.match(notice, /https:\/\/creativecommons\.org\/licenses\/by\/4\.0\//);
  assert.match(notice, /\bart\//);
  assert.match(notice, /\bfavicon\.svg\b/);
  assert.match(notice, /\bprocedural\b/i);
});

test('the release loads art and fonts and opens a game screen without leaving its base', async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const requests = [];
  const responses = new Map();
  page.on('request', (request) => requests.push(request.url()));
  page.on('response', (response) => responses.set(response.url(), response.status()));

  const [manifest, entry] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/art/manifest.json'), { timeout: 5_000 }),
    page.goto(`${origin}${base}index.html`),
  ]);
  assert.equal(entry.status(), 200);
  assert.equal(manifest.url(), `${origin}${base}art/manifest.json`);
  const logo = page.locator('img[alt="Pocket Aces"]');
  await logo.waitFor({ timeout: 5_000 });
  await logo.evaluate((img) => img.decode());
  await page.evaluate(() => Promise.all([
    document.fonts.load('12px "Jersey 15"'),
    document.fonts.load('12px "Press Start 2P"'),
  ]));
  await page.getByRole('button', { name: 'New run' }).click();
  await page.getByRole('heading', { name: 'Choose your starter' }).waitFor({ timeout: 5_000 });

  for (const file of ['art/manifest.json', 'art/logo.webp', 'fonts/jersey15.woff2', 'fonts/pressstart2p.woff2']) {
    assert.equal(responses.get(`${origin}${base}${file}`), 200, file);
  }
  for (const url of requests.filter((url) => /^https?:/.test(url))) {
    assert.ok(url.startsWith(`${origin}${base}`), `Request escaped the release: ${url}`);
  }
  for (const [url, status] of responses) {
    assert.ok(status < 400, `Request returned ${status}: ${url}`);
  }
});

test('the save import returns to the exact release entry and retains current save keys', async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(`${origin}${base}index.html`);
  await page.evaluate(() => localStorage.setItem('pocketaces.tutorialSeen', '1'));

  const payload = Buffer.from('{}').toString('base64url');
  await page.goto(`${origin}${base}import.html#v0.${payload}`);
  await page.waitForURL((url) => !url.pathname.endsWith('/import.html'), { timeout: 5_000 });
  assert.equal(page.url(), `${origin}${base}index.html`);
  await page.getByRole('button', { name: 'New run' }).waitFor({ timeout: 5_000 });
  assert.equal(await page.evaluate(() => localStorage.getItem('pocketaces.tutorialSeen')), '1');
});

test('the public release omits private packs and does not request the pack index', { skip: privateBuild }, async (t) => {
  await assert.rejects(access(join(dist, 'packs')), { code: 'ENOENT' });
  const page = await browser.newPage();
  t.after(() => page.close());
  const requests = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));

  await page.goto(`${origin}${base}index.html`);
  await page.getByRole('button', { name: 'New run' }).waitFor({ timeout: 5_000 });
  assert.deepEqual(requests.filter((path) => path.includes('/packs/')), []);
});

test('a private build resolves existing pack indexes, manifests and sprites under the base', { skip: !privateBuild }, async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.addInitScript(() => localStorage.setItem('pocketaces.settings', JSON.stringify({ overlay: 'release-test' })));

  const [index] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/packs/index.json'), { timeout: 5_000 }),
    page.goto(`${origin}${base}index.html`),
  ]);
  assert.equal(index.url(), `${origin}${base}packs/index.json`);
  assert.equal(index.status(), 200);
  const sprite = page.locator(`img[src="${base}packs/release-test/sprite.webp"]`);
  await sprite.waitFor({ timeout: 5_000 });
  await sprite.evaluate((img) => img.decode());
});
