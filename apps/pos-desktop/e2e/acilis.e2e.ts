import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { launchApp, type RunningApp } from './launch';

const require = createRequire(import.meta.url);
const ELECTRON = require('electron') as string;
const APP_DIR = resolve(__dirname, '..');
const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];

/** Starts the app as a plain process (no Playwright), resolves with its exit code. */
function runApp(env: Record<string, string>, timeoutMs = 30_000): Promise<number | null> {
  return new Promise((resolveExit, reject) => {
    const child = spawn(ELECTRON, [APP_DIR, ...sandbox], { env: { ...process.env, CRUMBLE_CONFIRM_CLOSE: '0', ...env }, stdio: 'ignore' });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('the app did not exit: it stayed alive'));
    }, timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
  });
}

const logText = (dataDir: string) =>
  readdirSync(join(dataDir, 'logs'))
    .map((f) => readFileSync(join(dataDir, 'logs', f), 'utf8'))
    .join('\n');

// "Haftada bir açılmıyor" (2026-12-03): a start that failed left a process with
// no window, and every later start quit at once because that process held the
// single-instance lock.
describe('Kasa açılışı', () => {
  let run: RunningApp | undefined;
  afterAll(async () => {
    await run?.close();
  });

  it('a start that fails shows the error and exits instead of staying alive without a window', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'crumble-acilis-'));
    const notAFile = join(dataDir, 'db-is-a-folder');
    mkdirSync(notAFile);
    const code = await runApp({ CRUMBLE_DATA_DIR: dataDir, CRUMBLE_DB_PATH: notAFile });
    expect(code).toBe(1);
    expect(logText(dataDir)).toContain('Kasa açılamadı');
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('the screen is loaded again when its process dies', async () => {
    run = await launchApp();
    await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer());
    // Checked from the main process: Playwright's page object stays "crashed".
    await expect
      .poll(
        () =>
          run!.app.evaluate(({ BrowserWindow }) => {
            const wc = BrowserWindow.getAllWindows()[0]!.webContents;
            return wc.isCrashed() ? false : wc.executeJavaScript("!!document.querySelector('.app')").catch(() => false);
          }),
        { timeout: 20_000 },
      )
      .toBe(true);
    expect(logText(dirname(run.dbPath))).toContain('Ekran süreci kapandı');
  });

  it('opening the POS again brings back a hidden window', async () => {
    const app = run!.app;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.hide());
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false);
    // The second start finds the lock taken and quits; the running one shows its window.
    const code = await runApp({ CRUMBLE_DATA_DIR: dirname(run!.dbPath), CRUMBLE_DB_PATH: run!.dbPath });
    expect(code).toBe(0);
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true);
  });
});
