// Start a local test server on port 18766 before running: node tests/printing.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    userDataDir: `/private/tmp/toolbox-print-tests-${process.pid}`,
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 1000 });
    await page.evaluateOnNewDocument(() => {
      if (window !== window.top) return;
      localStorage.setItem('mactoolbox_tour_done_v1', '1');
      window.__printRequests = [];
      window.powerupNativePrinting = true;
      window.webkit = { messageHandlers: { nativeApp: {
        postMessage: request => window.__printRequests.push(request),
      } } };
    });
    await page.goto(process.env.TOOLBOX_TEST_URL || 'http://127.0.0.1:18766/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof printCurrentDocument === 'function');
    const payload = async (type, path, setup) => {
      await page.evaluate(({ type, path }) => {
        viewMode = 'single'; openFailed = false;
        activeFileObj = { type, path, name: path.split('/').pop() };
        adaptUiForFileType(type);
      }, { type, path });
      if (setup) await page.evaluate(setup);
      const previous = await page.evaluate(() => window.__printRequests.length);
      await page.evaluate(() => printCurrentDocument());
      await page.waitForFunction(n => window.__printRequests.length === n + 1, {}, previous);
      return page.evaluate(() => window.__printRequests.at(-1));
    };

    let request = await payload('code', '/tmp/report.html', () => {
      currentCodePath = '/tmp/report.html';
      currentCodeRaw = '<!doctype html><html><head><style>@media print{h1{color:black}}</style></head><body><h1>Edited report</h1></body></html>';
      setDocDirtyState(true);
    });
    assert.match(request.html, /<h1>Edited report<\/h1>/);
    assert.match(request.html, /@media print/);
    assert.doesNotMatch(request.html, /leftSidebar|topbar|hudFileActions/);
    assert.equal(await page.evaluate(() => isCurrentDocDirty), true);
    console.log('PASS: HTML prints rendered, unsaved content and retains print CSS without toolbox UI');

    request = await payload('xlsx', '/tmp/report.xlsx', () => {
      currentCsvPath = '/tmp/report.xlsx';
      currentXlsxSheets = [{ name: 'Sheet <1>' }]; currentXlsxSheetIdx = 0;
      currentCsvHeaders = ['Name', 'Value'];
      currentCsvRows = Array.from({ length: 600 }, (_, i) => [`Row ${i}`, '<script>unsafe</script>']);
    });
    assert.match(request.html, /Sheet &lt;1&gt;/);
    assert.match(request.html, /Row 599/);
    assert.match(request.html, /&lt;script&gt;unsafe&lt;\/script&gt;/);
    assert.doesNotMatch(request.html, /<script>unsafe/);
    console.log('PASS: Excel prints all rows in current sheet and escapes cell values');

    request = await payload('markdown', '/tmp/notes.md', () => {
      currentMdPath = '/tmp/notes.md';
      document.getElementById('mdRendered').innerHTML = '<h2>Document only</h2>';
    });
    assert.match(request.html, /<h2>Document only<\/h2>/);
    assert.match(request.html, /table-header-group/);
    console.log('PASS: Markdown prints document content with pagination styles');

    request = await payload('pdf', '/tmp/report.pdf', () => { currentPdfPath = '/tmp/report.pdf'; });
    assert.equal(request.kind, 'pdf'); assert.equal(request.path, '/tmp/report.pdf');
    assert.equal(request.html, undefined);
    request = await payload('image', '/tmp/photo.png');
    assert.equal(request.kind, 'image'); assert.equal(request.path, '/tmp/photo.png');
    console.log('PASS: PDF and images route their original file to native printing');

    await page.evaluate(() => { setViewMode('grid'); });
    assert.equal(await page.$eval('#hudPrintBtn', el => getComputedStyle(el).display), 'none');
    const before = await page.evaluate(() => window.__printRequests.length);
    await page.keyboard.down('Meta'); await page.keyboard.press('p'); await page.keyboard.up('Meta');
    assert.equal(await page.evaluate(() => window.__printRequests.length), before);
    await payload('code', '/tmp/report.html', () => { currentCodePath = '/tmp/report.html'; currentCodeRaw = '<h1>Keyboard</h1>'; });
    await page.evaluate(() => setCodeEditMode(true));
    await page.focus('#codeTextarea');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'codeTextarea');
    const count = await page.evaluate(() => window.__printRequests.length);
    await page.keyboard.down('Meta'); await page.keyboard.press('p'); await page.keyboard.up('Meta');
    await page.waitForFunction(n => window.__printRequests.length === n + 1, {}, count);
    const clicks = await page.evaluate(() => window.__printRequests.length);
    await page.click('#hudPrintBtn');
    await page.waitForFunction(n => window.__printRequests.length === n + 1, {}, clicks);
    console.log('PASS: Cmd+P works from editor and does not print file list');

    await page.evaluate(() => { activeFileObj = { path: '/tmp/a.js', name: 'a.js' }; currentFileType = 'code'; syncTopBar(); });
    assert.equal(await page.$eval('#hudPrintBtn', el => getComputedStyle(el).display), 'none');
    console.log('PASS: unsuitable file types hide print button');
    const legacyCount = await page.evaluate(() => window.__printRequests.length);
    await page.evaluate(() => { currentFileType = 'image'; window.powerupNativePrinting = false; return printCurrentDocument(); });
    assert.equal(await page.evaluate(() => window.__printRequests.length), legacyCount);
    assert.match(await page.$eval('#toast', el => el.textContent), /重新啟動/);
    console.log('PASS: older native launcher requests restart instead of silently ignoring print');
    const windowsRequests = [];
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url().endsWith('/api/print-document')) {
        windowsRequests.push(JSON.parse(request.postData()));
        request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true,"queued":true}' });
      } else request.continue();
    });
    await page.evaluate(() => {
      window.powerupWindowsPrinting = true;
      currentFileType = 'code';
      activeFileObj = { path: '/tmp/windows.html', name: 'windows.html' };
      currentCodePath = '/tmp/windows.html'; currentCodeRaw = '<h1>Windows document</h1>';
      return printCurrentDocument();
    });
    assert.equal(windowsRequests.length, 1);
    assert.match(windowsRequests[0].html, /Windows document/);
    assert.equal(await page.evaluate(() => window.__printRequests.length), legacyCount);
    console.log('PASS: Windows printing uses its own authenticated API instead of the macOS bridge');
    await page.evaluate(file => { setDocDirtyState(false); return loadDirectory(file, null, true); }, path.join(__dirname, 'samples', 'demo_page.html'));
    await page.waitForFunction(() => currentCodePath.endsWith('demo_page.html'));
    for (const width of [900, 800]) {
      await page.setViewport({ width, height: 700 });
      for (const id of ['htmlPreviewBtn', 'htmlBrowserBtn']) {
        assert.equal(await page.evaluate(id => {
          const node = document.getElementById(id), rect = node.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return hit === node || node.contains(hit);
        }, id), true, id + ' should remain reachable at ' + width + 'px');
      }
      await page.click('#htmlPreviewBtn');
      assert.equal(await page.evaluate(() => htmlPreviewActive), true);
      await page.click('#htmlPreviewBtn');
      assert.equal(await page.evaluate(() => htmlPreviewActive), false);
    }
    console.log('PASS: HTML preview/browser actions remain clickable at 900px and 800px widths');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
