// Start the isolated server on port 18766, then run: node tests/explorer_ui.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

(async () => {
  const fixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbox-explorer-'));
  const markdown = '# 完整文件 🌏\n\n保留 **原始語法** 與所有內容。\n\n```json\n{"尾端":"完整 ✅"}\n```\n';
  const json = JSON.stringify(Array.from({length:700}, (_, i) => ({id:i, name:`資料 ${i}`, tail:i===699?'TAIL_SENTINEL':'內容'})), null, 2);
  const large = ' '.repeat(15 * 1024 * 1024 + 8) + '{"tail":"LARGE_TAIL_完整"}';
  fs.writeFileSync(path.join(fixtures, 'notes.md'), markdown);
  fs.writeFileSync(path.join(fixtures, 'records.json'), json);
  fs.writeFileSync(path.join(fixtures, 'large.json'), large);
  fs.writeFileSync(path.join(fixtures, 'report.html'), '<!doctype html><h1>Preview</h1>');
  fs.writeFileSync(path.join(fixtures, 'plain.txt'), 'Plain text');
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless:true, userDataDir:path.join(fixtures, 'chrome'),
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setCacheEnabled(false);
    await page.setViewport({width:1360, height:900});
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url().includes('/api/restore-browser')) request.respond({status:200,contentType:'application/json',body:'{"ok":true}'});
      else request.continue();
    });
    await page.evaluateOnNewDocument(() => {
      if (window !== top) return;
      localStorage.setItem('mactoolbox_tour_done_v1', '1');
      window.__copied = null;
      Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{
        writeText:async text => { window.__copied = text; },
        write:async items => { window.__copied = await (await items[0].getType('text/plain')).text(); },
      }});
    });
    await page.goto(process.env.TOOLBOX_TEST_URL || 'http://127.0.0.1:18766/', {waitUntil:'domcontentloaded'});
    await page.waitForSelector('#explorerCopyBtn');
    const open = async name => {
      await page.evaluate(file => loadDirectory(file,null,true), path.join(fixtures,name));
      await page.waitForFunction(name => {
        const source = currentFileType === 'json' ? currentJsonPath : currentFileType === 'markdown' ? currentMdPath : currentCodePath;
        return activeFileObj?.name === name && source === activeFileObj.path && !document.getElementById('explorerCopyBtn').disabled;
      }, {}, name);
    };
    const copy = async () => {
      await page.evaluate(() => { window.__copied = null; });
      await page.click('#explorerCopyBtn');
      await page.waitForFunction(() => window.__copied !== null);
      return page.evaluate(() => window.__copied);
    };
    const hit = async selector => {
      assert.equal(await page.$eval(selector, el => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return r.width>0 && r.height>0 && r.x>=0 && r.right<=innerWidth && r.bottom<=innerHeight && (top===el || el.contains(top));
      }), true, `${selector} must be visible and clickable`);
    };
    for (const id of ['btnCloudSync','btnFileAssociations','btnTopGPhotos','btnAppUpdatePill','appLangBtn','recursiveBtn','revealFolderBtn','topbarRevealBtn']) {
      assert.equal(await page.$$eval('#'+id,nodes=>nodes.length),1,`${id} is preserved`);
    }

    await open('notes.md');
    assert.equal(await copy(), markdown);
    assert.equal(await page.$eval('#rightSidebar', el => el.classList.contains('collapsed')), true);
    await page.click('#explorerEditBtn');
    const edited = markdown + '\n尚未儲存的修改 ✅\n';
    await page.$eval('#mdTextarea', (el,value) => {el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}, edited);
    assert.equal(await copy(), edited);
    for (const modifier of ['Meta','Control']) {
      await page.evaluate(() => {window.__copied=null;});
      await page.keyboard.down(modifier); await page.keyboard.down('Shift'); await page.keyboard.press('KeyC');
      await page.keyboard.up('Shift'); await page.keyboard.up(modifier);
      await page.waitForFunction(() => window.__copied!==null);
      assert.equal(await page.evaluate(()=>window.__copied),edited);
    }
    await hit('#explorerSaveBtn');
    await page.click('#explorerDocumentTools > summary');
    assert.equal(await page.evaluate(() => isCurrentDocDirty), true);
    await hit('#mdDiscardBtn');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {document.activeElement.blur();getSelection().removeAllRanges();});
    await page.keyboard.down('Meta'); await page.keyboard.press('a'); await page.keyboard.up('Meta');
    assert.equal(await page.evaluate(() => {
      const data = new DataTransfer();document.getElementById('mdRendered').dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));return data.getData('text/plain');
    }), edited);
    assert.equal(await page.evaluate(() => {
      const root=document.querySelector('#mdRendered h1').firstChild;
      const range=document.createRange();range.setStart(root,0);range.setEnd(root,2);getSelection().removeAllRanges();getSelection().addRange(range);
      return document.getElementById('mdRendered').dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:new DataTransfer()}));
    }), true, 'partial text selection keeps native copy');
    assert.equal(await page.evaluate(()=>document.getElementById('mdRendered').dispatchEvent(new KeyboardEvent('keydown',{key:'c',metaKey:true,bubbles:true,cancelable:true}))),true);
    await page.evaluate(() => discardMarkdownChanges());
    console.log('PASS: Markdown copies exact raw Unicode/fences and unsaved changes; scoped Select All and partial selection work');

    await open('records.json');
    for (const mode of ['tree','grid','table','code']) {
      await page.evaluate(mode => {setJsonViewMode(mode);if(mode==='tree')collapseAllJsonNodes();}, mode);
      assert.equal(await copy(), json, `${mode} copies all 700 rows`);
    }
    await page.$eval('#jsonTextarea', el => {el.value='{"invalid":\n未儲存';el.dispatchEvent(new Event('input',{bubbles:true}));});
    assert.equal(await copy(), '{"invalid":\n未儲存');
    await page.evaluate(() => {currentJsonRaw=originalJsonRaw;setDocDirtyState(false);});
    console.log('PASS: Every JSON view copies the original full 700 rows; invalid unsaved text also copies exactly');

    await open('large.json');
    assert.equal(await page.evaluate(() => currentJsonTruncated), true);
    assert.equal(await page.$eval('#jsonTextarea', el => el.readOnly), true);
    assert.equal(await page.$eval('#jsonSourceNotice', el => el.hidden), false);
    assert.equal(await copy(), large);
    await page.evaluate(() => {formatJsonEditor(2);sortKeysJsonEditor();repairJsonEditor();saveJsonFile();triggerSaveAs();});
    assert.equal(fs.readFileSync(path.join(fixtures,'large.json'),'utf8'), large);
    await page.evaluate(() => loadFullJsonDocument());
    assert.equal(await page.evaluate(() => currentJsonTruncated), false);
    assert.equal(await page.$eval('#jsonTextarea', el => el.readOnly), false);
    assert.equal(await page.evaluate(() => currentJsonRaw), large);
    console.log('PASS: >15 MiB JSON copies its tail, prevents saving truncated data, and explicitly loads the complete editable source');

    await open('notes.md');
    await page.evaluate(() => {
      navigator.clipboard.writeText=async()=>{throw new Error('denied');};
      navigator.clipboard.write=async()=>{throw new Error('denied');};
      window.__execCommand=document.execCommand;
      document.execCommand=()=>false;
    });
    await page.click('#explorerCopyBtn');
    await page.waitForSelector('#fullCopyDialog[open]');
    assert.equal(await page.$eval('#fullCopyTextarea',el=>el.value),markdown);
    assert.equal(await page.$eval('#fullCopyTextarea',el=>el.selectionEnd-el.selectionStart),markdown.length);
    await page.evaluate(() => {document.getElementById('fullCopyDialog').close();document.execCommand=()=>true;});
    await page.evaluate(() => copyFullDocumentContent());
    assert.equal(await page.$eval('#fullCopyDialog',el=>el.open),false);
    await page.evaluate(() => {document.execCommand=window.__execCommand;navigator.clipboard.writeText=async text=>{window.__copied=text;};});
    console.log('PASS: Clipboard rejection offers the complete selected text; successful fallback does not show a failure dialog');

    fs.mkdirSync('.cache/ui-redesign',{recursive:true});
    await page.screenshot({path:'.cache/ui-redesign/markdown.png'});
    for (const width of [1360,900,800]) {
      await page.setViewport({width,height:900});
      for (const selector of ['#explorerOpenBtn','#explorerCopyBtn','#explorerEditBtn','#hudPrintBtn','#explorerFileMenu > summary','#explorerDocumentTools > summary']) await hit(selector);
      await page.click('#explorerFileMenu > summary');
      await new Promise(resolve=>setTimeout(resolve,50));
      await hit('#hudSaveAsBtn');
      await page.keyboard.press('Escape');
      await page.click('#explorerSettingsMenu > summary');
      await new Promise(resolve=>setTimeout(resolve,50));
      await hit('#btnFileAssociations');
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),true);
      assert.equal(await page.$eval('#leftNavList',el=>el.getBoundingClientRect().height>=200),true,'file list keeps usable vertical space');
    }
    await page.screenshot({path:'.cache/ui-redesign/markdown-800.png'});
    await page.setViewport({width:1360,height:900});
    await open('records.json');
    await page.click('#jsonModeTreeBtn');
    await page.screenshot({path:'.cache/ui-redesign/json.png'});
    await open('report.html');
    await hit('#htmlPreviewBtn'); await hit('#htmlBrowserBtn');
    await open('plain.txt');
    assert.equal(await page.$eval('#explorerHtmlActions',el=>el.hidden),true);
    await page.click('#modeGridBtn');
    assert.equal(await page.$eval('#explorerCopyBtn',el=>el.disabled),true);
    assert.equal(await page.$eval('#explorerDocumentTools',el=>el.hidden),true);
    const duplicateIds=await page.evaluate(()=>Array.from(document.querySelectorAll('[id]')).map(el=>el.id).filter((id,i,ids)=>ids.indexOf(id)!==i));
    assert.deepEqual(duplicateIds,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS: Major actions and menus stay clickable at 1360/900/800 px; HTML and JSON controls follow file type; no runtime errors or duplicate IDs');
  } finally {await browser.close();fs.rmSync(fixtures,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
