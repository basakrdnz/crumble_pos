import { execSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import type pg from 'pg';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findPgBin, type PgCluster, startCluster } from '../test/pgCluster';
import { type FakeSupabase, fakeSupabase, PARTNER_USER } from './fakeSupabase';
import { openShiftUi } from './helpers';
import { launchApp, type RunningApp, snap, unlock } from './launch';

const bin = findPgBin();
const USERS = { device: 'kasa@crumble.test', partner: 'ortak@crumble.test' };
const MOBILE = resolve(__dirname, '../../manager-mobile');
const CHROMIUM = '/opt/pw-browsers/chromium';

function serveStatic(dir: string, port: number): Promise<Server> {
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ttf': 'font/ttf' };
  const server = createServer((req, res) => {
    let file = join(dir, decodeURIComponent(new URL(req.url!, 'http://x').pathname));
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(dir, 'index.html');
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
    createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}

// Yardım çağrısı (2026-11-28): kasadan çağrı → telefonlara özel sesli bildirim →
// telefonda "Başak geliyor" → kasada görünür, diğer telefona haber gider.
describe.skipIf(!bin || !existsSync(CHROMIUM))('Yardım çağrısı (kasa + telefon + sahte Supabase + gerçek Postgres)', () => {
  let cluster: PgCluster;
  let db: pg.Client;
  let pool: pg.Pool;
  let cloud: FakeSupabase;
  let run: RunningApp;
  let web: Server;
  let browser: Browser;
  let phone: Page;
  const cloudPort = 54000 + Math.floor(Math.random() * 900);
  const webPort = cloudPort + 1000;

  beforeAll(async () => {
    cluster = await startCluster(bin!);
    db = await cluster.connect();
    pool = cluster.pool();
    await db.query('insert into auth.users (id) values ($1)', [PARTNER_USER]);
    await db.query('insert into public.partners (user_id, email) values ($1, $2)', [PARTNER_USER, USERS.partner]);
    await db.query(
      `insert into public.push_tokens (token, user_id) values ('ExponentPushToken[nalan]', $1), ('ExponentPushToken[basak]', $1)`,
      [PARTNER_USER],
    );
    cloud = fakeSupabase(pool, cloudPort, USERS);
    await cloud.start();

    execSync('npx expo export --platform web --output-dir dist-e2e-yardim', {
      cwd: MOBILE,
      stdio: 'pipe',
      env: { ...process.env, EXPO_PUBLIC_SUPABASE_URL: cloud.url, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-test', EXPO_PUBLIC_POLL_MS: '2000' },
    });
    web = await serveStatic(join(MOBILE, 'dist-e2e-yardim'), webPort);
    browser = await chromium.launch({ executablePath: CHROMIUM });
    phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
    phone.on('pageerror', (e) => console.log('[telefon hata]', e.message));

    run = await launchApp();
    await unlock(run.page);
  }, 240_000);

  afterAll(async () => {
    await run?.close();
    await browser?.close();
    web?.close();
    await cloud?.stop();
    await pool?.end();
    await db?.end();
    cluster?.stop();
  });

  it('asks first; without the cloud it says it could not send', async () => {
    const { page } = run;
    await openShiftUi(page);
    const button = page.getByRole('button', { name: 'Yardım çağır' });
    await button.click();
    await page.getByRole('dialog', { name: 'Yardım çağrılsın mı?' }).waitFor();
    await snap(page, 'yardim-onay');
    await page.keyboard.press('Enter'); // focus is on Vazgeç: Enter never calls
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0);
    await button.click();
    await page.getByRole('button', { name: 'Evet, çağır' }).click();
    await page.getByRole('button', { name: 'Gönderilemedi · Tekrar dene' }).waitFor();
    await expect.poll(() => page.getByRole('alert').textContent()).toContain('Bulut bağlantısı kurulmamış');
    expect(Number((await db.query('select count(*) as n from public.help_calls')).rows[0].n)).toBe(0);
  });

  it('sends the call to every phone with its own sound', async () => {
    const { page } = run;
    await page.getByTestId('sync-status').click();
    await page.getByLabel('Supabase adresi').fill(cloud.url);
    await page.getByLabel('Publishable (anon) key').fill('anon-test-key');
    await page.getByLabel('Cihaz e-postası').fill(USERS.device);
    await page.getByLabel('Cihaz şifresi').fill('cihaz-sifresi');
    await page.getByRole('button', { name: 'Bağlan', exact: true }).click();
    await expect.poll(() => page.getByTestId('sync-status').textContent(), { timeout: 20_000 }).toMatch(/Senkron ✓/);

    await page.getByRole('button', { name: 'Satış', exact: true }).click();
    await page.getByRole('button', { name: 'Gönderilemedi · Tekrar dene' }).click();
    await expect.poll(() => page.getByTestId('help-state').textContent()).toMatch(/^Yardım çağrıldı · \d\d:\d\d$/);
    await snap(page, 'yardim-cagrildi');

    const calls = (await db.query('select id, responder from public.help_calls')).rows;
    expect(calls).toHaveLength(1);
    const push = (await db.query(`select body from net.calls where body->0->>'title' = 'Kasada yardım lazım'`)).rows;
    expect(push).toHaveLength(1);
    const messages = push[0].body as { to: string; sound: string; data: { type: string; id: string } }[];
    expect(messages.map((m) => m.to).sort()).toEqual(['ExponentPushToken[basak]', 'ExponentPushToken[nalan]']);
    expect(messages.every((m) => m.sound === 'yardim.wav' && m.data.type === 'help_call' && m.data.id === calls[0].id)).toBe(true);
  });

  it('on the phone one picks who is coming; the POS shows it', async () => {
    const { page } = run;
    await phone.goto(`http://127.0.0.1:${webPort}/`);
    await phone.getByLabel('E-posta').fill(USERS.partner);
    await phone.getByLabel('Şifre').fill('x');
    await phone.getByRole('button', { name: 'Giriş' }).click();
    // Bugün shows the call too (in case the push was missed).
    await phone.getByTestId('today-help').filter({ hasText: 'Kasada yardım lazım' }).waitFor({ timeout: 20_000 });
    await phone.getByTestId('today-help').click();
    await phone.getByText('Kim geliyor?').waitFor();
    await phone.waitForTimeout(800); // the full-screen modal slides in
    await snap(phone, 'yardim-telefon');
    await phone.getByTestId('help-Başak').click();
    await phone.getByText('Başak geliyor').first().waitFor();
    await snap(phone, 'yardim-telefon-cevap');

    await expect.poll(() => page.getByTestId('help-state').textContent(), { timeout: 15_000 }).toMatch(/^Başak geliyor · \d\d:\d\d$/);
    await snap(page, 'yardim-geliyor');
    // Web has no push token: every registered phone gets "Başak geliyor".
    const coming = (await db.query(`select body from net.calls where body->0->>'title' = 'Başak geliyor'`)).rows;
    expect(coming).toHaveLength(1);
    expect(Number((await db.query(`select count(*) as n from public.help_calls where responder = 'Başak'`)).rows[0].n)).toBe(1);
  });

  it('a second answer gets who is already coming, and only the other phones hear it', async () => {
    const [call] = (await db.query('select id from public.help_calls')).rows;
    const login = await fetch(`${cloud.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: USERS.partner, password: 'x' }),
    });
    const { access_token } = (await login.json()) as { access_token: string };
    const answer = await fetch(`${cloud.url}/rest/v1/rpc/help_respond`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${access_token}` },
      body: JSON.stringify({ p_id: call.id, p_name: 'Nalan', p_token: 'ExponentPushToken[nalan]' }),
    });
    expect(await answer.json()).toBe('Başak');
    expect(Number((await db.query(`select count(*) as n from net.calls where body->0->>'title' = 'Nalan geliyor'`)).rows[0].n)).toBe(0);
  });

  it('a phone can turn help calls off: no card on Bugün', async () => {
    await phone.goto(`http://127.0.0.1:${webPort}/settings`);
    await phone.getByTestId('help-switch').click();
    await snap(phone, 'yardim-ayar');
    await phone.goto(`http://127.0.0.1:${webPort}/`);
    await phone.getByTestId('today-revenue').waitFor({ timeout: 20_000 });
    await phone.waitForTimeout(1000);
    expect(await phone.getByTestId('today-help').count()).toBe(0);
  });

  it('the POS can call again right away (no automatic repeat)', async () => {
    const { page } = run;
    await page.getByRole('button', { name: 'Tekrar çağır' }).click();
    await page.getByRole('button', { name: 'Evet, çağır' }).click();
    await expect.poll(() => page.getByTestId('help-state').textContent()).toMatch(/^Yardım çağrıldı · \d\d:\d\d$/);
    await page.getByRole('button', { name: 'Tekrar çağır' }).waitFor();
    expect(Number((await db.query('select count(*) as n from public.help_calls')).rows[0].n)).toBe(2);
    expect(Number((await db.query(`select count(*) as n from net.calls where body->0->>'title' = 'Kasada yardım lazım'`)).rows[0].n)).toBe(2);
  });
});
