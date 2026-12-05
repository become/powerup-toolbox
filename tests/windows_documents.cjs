// Windows runner smoke test: opens isolated test windows, never sends a physical print job.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const puppeteer = require('puppeteer-core');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(250);
  }
  throw Error(`Timed out: ${label}`);
}

(async () => {
  assert.equal(process.platform, 'win32', 'This test requires Windows');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'powerup-document-test-'));
  const printLog = path.join(directory, 'print-events.jsonl');
  const browserLog = path.join(directory, 'browser-events.jsonl');
  const debugPort = 19222;
  const exe = path.resolve('release_win/PowerUpToolbox/PowerUpToolbox.exe');
  const processHandle = spawn(exe, [], { env: { ...process.env, POWERUP_DATA_DIR: directory,
    POWERUP_DEBUG_PORT: String(debugPort), POWERUP_TEST_PRINT_LOG: printLog,
    POWERUP_TEST_HTML_BROWSER_LOG: browserLog, MACTOOLBOX_PORT: '19223' } });
  let browser;
  const events = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  try {
    await until(async () => {
      if (processHandle.exitCode !== null) throw Error(`App exited early: ${processHandle.exitCode}`);
      try { return (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok; } catch { return false; }
    }, 'WebView2 debugging endpoint');
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null });
    const page = await until(async () => (await browser.pages()).find(page => page.url().startsWith('http://127.0.0.1:')), 'application page');
    const clickAction = async selector => {
      const hit = await page.$eval(selector, node => {
        const rect = node.getBoundingClientRect();
        const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return { reachable: target === node || node.contains(target), target: target?.id || target?.tagName,
          x: rect.x, width: rect.width, viewport: innerWidth };
      });
      assert.equal(hit.reachable, true, selector + ' blocked: ' + JSON.stringify(hit));
      await page.click(selector);
    };
    await page.waitForFunction(() => window.powerupWindowsPrinting === true && typeof printCurrentDocument === 'function', { timeout: 60000 });
    await page.evaluate(() => { if (typeof closeOnboardingTour === 'function') closeOnboardingTour(true); });
    const html = path.join(directory, '報表 & name#1.html');
    fs.writeFileSync(html, '<!doctype html><html><head><title>Windows print smoke</title></head><body><h1>PRINT_NATIVE_SMOKE</h1><div id="counter"></div><script>document.getElementById("counter").textContent="Script rendered"</script></body></html>');

    await page.keyboard.down('Control'); await page.keyboard.press('o'); await page.keyboard.up('Control');
    await page.waitForSelector('#openPathDialog[open]');
    await page.type('#openPathInput', html);
    await page.keyboard.press('Enter');
    await page.waitForFunction(expected => currentCodePath.replace(/\\/g, '/').split('/').at(-1) === expected && currentCodeRaw.includes('PRINT_NATIVE_SMOKE'), {}, path.basename(html));
    console.log('PASS: Windows Ctrl+O opens a Unicode path');

    await clickAction('#htmlPreviewBtn');
    await page.waitForFunction(() => htmlPreviewActive);
    const embedded = await (await page.$('#htmlPreviewFrame')).contentFrame();
    await embedded.waitForFunction(() => document.getElementById('counter')?.textContent === 'Script rendered');
    await clickAction('#htmlPreviewBtn');
    console.log('PASS: Windows sandboxed HTML preview renders scripts and returns to source');

    const opened = page.waitForResponse(response => response.url().endsWith('/api/open-html-browser'));
    opened.catch(() => {}); // A click failure should not produce a second unhandled timeout during cleanup.
    await clickAction('#htmlBrowserBtn');
    assert.equal((await (await opened).json()).ok, true);
    const launch = await until(() => events(browserLog).find(event => event.event === 'browser'), 'default browser command');
    assert.match(launch.command[0], /\.exe$/i);
    assert.match(launch.command[1], /^file:\/\//);
    assert.match(launch.command[1], /%23/);
    assert.doesNotMatch(path.basename(launch.command[0]), /PowerUpToolbox/i);
    console.log('PASS: HTML resolves system HTTPS browser and passes a single encoded file URI');

    await page.evaluate(() => setCodeEditMode(true));
    await page.focus('#codeTextarea');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'codeTextarea');
    await page.keyboard.down('Control'); await page.keyboard.press('p'); await page.keyboard.up('Control');
    const ready = await until(() => {
      const log = events(printLog);
      const failure = log.find(event => event.event === 'error');
      if (failure) throw Error(failure.message);
      return log.find(event => event.event === 'ready');
    }, 'native print preview');
    assert.equal(ready.system_print_ui_available, true);
    assert.equal(ready.kind, 'html');
    const preview = await until(async () => (await browser.pages()).find(page => page.url() === ready.url), 'isolated print document');
    assert.equal(await preview.$eval('h1', node => node.textContent), 'PRINT_NATIVE_SMOKE');
    assert.equal(await preview.evaluate(() => typeof window.pywebview), 'undefined');
    assert.equal(await preview.$('#leftSidebar'), null);
    const origin = new URL(page.url()).origin;
    const blocked = await preview.evaluate(async origin => {
      try { await fetch(origin + '/api/list', { credentials: 'include' }); return false; } catch { return true; }
    }, origin);
    assert.equal(blocked, true);
    console.log('PASS: native WebView2 print preview loads document, exposes system-print API, and cannot access app API/bridge');

    await page.keyboard.down('Control'); await page.keyboard.press('w'); await page.keyboard.up('Control');
    await page.waitForFunction(() => viewMode === 'grid');
    console.log('PASS: Windows Ctrl+W returns to list without closing app');
  } finally {
    if (browser) browser.disconnect();
    if (processHandle.exitCode === null) {
      const killer = spawn(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(processHandle.pid), '/T', '/F']);
      await new Promise(resolve => killer.once('exit', resolve));
    }
    if (processHandle.exitCode === null) await Promise.race([new Promise(resolve => processHandle.once('exit', resolve)), delay(5000)]);
    const log = path.join(directory, 'logs', 'launcher.log');
    if (fs.existsSync(log)) console.log(fs.readFileSync(log, 'utf8').slice(-7000));
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
