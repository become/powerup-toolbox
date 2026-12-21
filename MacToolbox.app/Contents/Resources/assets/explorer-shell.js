/* File-manager layout and document copy actions. Existing viewer IDs remain stable. */
function explorerButton(label, action, className = 'btn') {
  const button = document.createElement('button');
  button.type = 'button'; button.className = className; button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

function explorerMenu(id, label) {
  const menu = document.createElement('details');
  menu.id = id; menu.className = 'explorer-menu';
  const summary = document.createElement('summary'); summary.textContent = label;
  const panel = document.createElement('div'); panel.className = 'explorer-menu-panel';
  menu.append(summary, panel);
  menu.addEventListener('toggle', () => {
    if (menu.open) {
      document.querySelectorAll('.explorer-menu[open]').forEach(other => { if (other !== menu) other.open = false; });
      const anchor = summary.getBoundingClientRect();
      panel.style.position = 'fixed';
      panel.style.top = Math.min(anchor.bottom + 8, innerHeight - 100) + 'px';
      panel.style.left = Math.max(12, Math.min(anchor.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 12)) + 'px';
      panel.style.right = 'auto';
      panel.style.maxHeight = Math.max(80, innerHeight - anchor.bottom - 24) + 'px';
    }
  });
  return { menu, panel };
}

function setupExplorerLayout() {
  if (document.documentElement.classList.contains('explorer-shell')) return;
  document.documentElement.classList.add('explorer-shell');
  const bar = document.querySelector('.topbar');
  const oldActions = document.querySelector('.topbar-right');
  const formats = document.querySelector('.topbar-center');
  const heading = document.querySelector('.hud-bar > div:first-child');
  const hud = document.querySelector('.hud-bar');
  hud.classList.add('explorer-documentbar'); heading.classList.add('explorer-document-heading');
  const commands = document.createElement('div'); commands.className = 'explorer-app-actions';
  const open = explorerButton('開啟檔案…', () => openPathDialog(), 'btn primary');
  open.id = 'explorerOpenBtn'; open.title = '輸入完整檔案或資料夾路徑';
  commands.append(open);
  const views = document.createElement('div'); views.className = 'btn-group explorer-view-switch';
  for (const [id, label] of [['modeGridBtn', '瀏覽'], ['modeSingleBtn', '預覽']]) {
    const button = document.getElementById(id); button.textContent = label; views.append(button);
  }
  commands.append(views);
  const tools = explorerMenu('explorerToolsMenu', '工具');
  const settings = explorerMenu('explorerSettingsMenu', '設定');
  const moveAction = (selector, panel) => {
    const node = oldActions.querySelector(selector);
    if (node) panel.append(node);
  };
  ['[onclick="openScratchpad()"]', '#btnCloudSync', '#btnTopGPhotos', '[onclick="triggerScreenshot(\'interactive\')"]',
    '[onclick="triggerScreenshot(\'clipboard\')"]', '[onclick="pickNativePath(\'file\')"]'].forEach(selector => moveAction(selector, tools.panel));
  tools.panel.append(explorerButton('選取資料夾…', () => pickNativePath('folder')));
  tools.panel.append(document.getElementById('recursiveBtn'));
  tools.panel.append(document.getElementById('revealFolderBtn'));
  ['#btnFileAssociations', '#btnAppUpdatePill', '#appLangBtn', '[onclick="startOnboardingTour(0)"]'].forEach(selector => moveAction(selector, settings.panel));
  const version = document.createElement('div'); version.className = 'explorer-menu-note'; version.append('目前版本 ', document.getElementById('appVersionBadge'));
  settings.panel.append(version);
  commands.append(tools.menu, settings.menu);
  const inspector = oldActions.querySelector('[onclick="toggleRightSidebar()"]');
  inspector.id = 'explorerInspectorBtn'; inspector.textContent = '詳細資料'; inspector.setAttribute('aria-controls', 'rightSidebar');
  commands.append(inspector);
  oldActions.remove(); bar.append(commands);

  const location = document.createElement('nav'); location.className = 'explorer-location-bar'; location.setAttribute('aria-label', '資料夾位置');
  bar.after(location);
  const up = document.getElementById('upDirBtn'); up.textContent = '↑'; up.setAttribute('aria-label', '上一層資料夾');
  const address = document.createElement('div'); address.className = 'explorer-address';
  location.append(up, address);
  address.append(document.getElementById('breadcrumbBar'), document.getElementById('pathInputWrap'));
  const editPath = document.getElementById('togglePathInputBtn'); editPath.textContent = '編輯路徑';
  document.getElementById('pathInput').setAttribute('aria-label', '完整檔案或資料夾路徑');
  location.append(up, address, editPath); bar.after(location);
  document.getElementById('pathInput').addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); togglePathInputBox(); }
  });
  heading.append(document.getElementById('currentModePill'));

  const primary = document.createElement('div'); primary.className = 'explorer-primary-actions';
  hud.append(primary);
  const copy = explorerButton('複製完整內容', () => copyFullDocumentContent(), 'btn primary');
  copy.id = 'explorerCopyBtn'; copy.title = '完整原始內容，包含未儲存修改；不受節點折疊或搜尋影響（' + (IS_WIN ? 'Ctrl+Shift+C' : '⌘⇧C') + '）';
  const edit = explorerButton('編輯', () => explorerEditDocument()); edit.id = 'explorerEditBtn';
  const save = explorerButton('儲存變更', () => triggerQuickSave(), 'btn primary'); save.id = 'explorerSaveBtn';
  const more = explorerMenu('explorerFileMenu', '更多');
  primary.append(more.menu);
  const oldFileActions = document.getElementById('hudFileActions');
  more.panel.append(oldFileActions);
  more.panel.append(explorerButton('複製 Markdown 原始碼', () => copyFullDocumentContent()));
  more.panel.lastChild.id = 'explorerCopyMarkdownAction';
  const rich = explorerButton('複製排版後內容', () => copyMdRichText()); rich.id = 'explorerCopyRichAction'; more.panel.append(rich);
  const originalReveal = oldActions.querySelector('#topbarRevealBtn');
  if (originalReveal) { originalReveal.hidden = true; more.panel.append(originalReveal); }
  const fileTools = explorerMenu('explorerDocumentTools', '文件工具');
  const modeBar = document.createElement('div'); modeBar.className = 'explorer-contextbar';
  hud.after(modeBar); modeBar.append(fileTools.menu);
  formats.classList.add('explorer-format-toolbar'); fileTools.panel.append(formats);
  const html = document.createElement('div'); html.id = 'explorerHtmlActions'; html.className = 'explorer-context-actions';
  html.append(document.getElementById('htmlPreviewBtn'), document.getElementById('htmlBrowserBtn'));
  const jsonModes = document.createElement('div'); jsonModes.id = 'explorerJsonModes'; jsonModes.className = 'btn-group';
  ['jsonModeCodeBtn', 'jsonModeTreeBtn', 'jsonModeGridBtn', 'jsonModeTableBtn'].forEach((id, i) => {
    const button = document.getElementById(id); button.textContent = ['原始碼', '樹狀', '網格', '表格'][i]; jsonModes.append(button);
  });
  modeBar.append(html, jsonModes, fileTools.menu);
  primary.append(copy, edit, save, document.getElementById('hudPrintBtn'), more.menu);
  hud.append(primary); hud.after(modeBar);
  const notice = document.createElement('div'); notice.id = 'jsonSourceNotice'; notice.className = 'explorer-source-notice'; notice.hidden = true;
  notice.append('目前為大型 JSON 的節錄預覽；全文複製會讀取完整來源。 ');
  notice.append(explorerButton('載入全文後編輯', () => loadFullJsonDocument()));
  document.getElementById('jsonStage').prepend(notice);
  try { document.getElementById('rightSidebar').classList.toggle('collapsed', localStorage.getItem('powerup_inspector_open_v1') !== '1'); } catch (_) {}
  document.addEventListener('click', event => {
    document.querySelectorAll('.explorer-menu[open]').forEach(menu => {
      if (!menu.contains(event.target)) menu.open = false;
      else if (event.target.closest('button') && menu.id !== 'explorerDocumentTools') menu.open = false;
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.querySelector('.explorer-menu[open]')) {
      document.querySelectorAll('.explorer-menu[open]').forEach(menu => menu.open = false);
      event.preventDefault(); event.stopPropagation();
    }
  }, true);
  installDocumentCopyShortcuts();
  syncExplorerControls();
}

function syncExplorerControls() {
  if (!document.getElementById('explorerCopyBtn')) return;
  const active = Boolean(activeFileObj && viewMode !== 'grid' && !openFailed);
  const text = ['markdown', 'json', 'xml', 'code', 'docx'].includes(currentFileType);
  document.getElementById('explorerCopyBtn').disabled = !active || !text;
  document.getElementById('explorerCopyBtn').hidden = !active || !text;
  document.getElementById('explorerEditBtn').textContent = (currentFileType === 'markdown' && mdEditMode) || (currentFileType === 'code' && codeEditMode) || (['csv','xlsx'].includes(currentFileType) && csvEditMode) ? '結束編輯' : '編輯';
  document.getElementById('explorerEditBtn').hidden = !active || !['markdown', 'json', 'xml', 'code', 'csv', 'xlsx'].includes(currentFileType);
  document.getElementById('explorerSaveBtn').hidden = !active || !isCurrentDocDirty;
  document.getElementById('explorerFileMenu').hidden = !active;
  document.getElementById('explorerDocumentTools').hidden = !active;
  document.getElementById('explorerHtmlActions').hidden = !(active && currentFileType === 'code' && isHtmlFile(activeFileObj.path));
  document.getElementById('explorerJsonModes').hidden = !(active && ['json', 'xml'].includes(currentFileType));
  document.getElementById('explorerCopyMarkdownAction').hidden = currentFileType !== 'markdown';
  document.getElementById('explorerCopyRichAction').hidden = !['markdown', 'docx'].includes(currentFileType);
  document.getElementById('explorerInspectorBtn').setAttribute('aria-expanded', String(!document.getElementById('rightSidebar').classList.contains('collapsed')));
}

async function explorerEditDocument() {
  if (currentFileType === 'markdown') setMdEditMode(!mdEditMode);
  else if (currentFileType === 'code') setCodeEditMode(!codeEditMode);
  else if (['json', 'xml'].includes(currentFileType)) {
    if (currentJsonTruncated) await loadFullJsonDocument();
    if (!currentJsonTruncated) { setJsonViewMode('code'); document.getElementById('jsonTextarea').focus(); }
  } else if (['csv', 'xlsx'].includes(currentFileType)) setCsvEditMode(!csvEditMode);
  syncExplorerControls();
}

function setJsonSourceState(truncated) {
  currentJsonTruncated = Boolean(truncated);
  const textarea = document.getElementById('jsonTextarea');
  textarea.readOnly = currentJsonTruncated;
  const notice = document.getElementById('jsonSourceNotice');
  if (notice) notice.hidden = !currentJsonTruncated;
  for (const name of ['formatJsonEditor', 'sortKeysJsonEditor', 'repairJsonEditor']) {
    document.querySelectorAll('[onclick^="' + name + '"]').forEach(button => button.disabled = currentJsonTruncated);
  }
}

async function loadFullJsonDocument() {
  if (!currentJsonPath) return;
  const path = currentJsonPath;
  showToast('正在載入完整 JSON…');
  await loadAndRenderJson(path, true);
}

function documentSourceForCopy() {
  if (viewMode === 'grid' || openFailed) throw new Error('請先開啟文件');
  const path = activeFileObj?.path;
  if (['markdown', 'docx'].includes(currentFileType)) {
    if (path && currentMdPath !== path) throw new Error('文件尚未載入完成');
    return currentFileType === 'docx' ? document.getElementById('mdRendered').innerText : currentMdRaw;
  }
  if (['json', 'xml'].includes(currentFileType)) {
    if (path && currentJsonPath && currentJsonPath !== path) throw new Error('文件尚未載入完成');
    if (currentJsonTruncated && currentJsonPath) {
      const source = currentJsonPath;
      return fetch('/api/json?' + new URLSearchParams({path: source, full: '1'})).then(response => response.json()).then(data => {
        if (!data.ok || data.truncated) throw new Error(data.error || '無法讀取完整檔案');
        return data.content;
      });
    }
    return currentJsonRaw;
  }
  if (currentFileType === 'code') {
    if (path && currentCodePath !== path) throw new Error('文件尚未載入完成');
    return currentCodeRaw;
  }
  throw new Error('此格式請使用文件工具中的複製功能');
}

async function writeCompleteClipboard(value) {
  const clipboard = navigator.clipboard;
  if (typeof value !== 'string' && clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      // Construct the promised ClipboardItem during the click gesture, before the network await.
      await clipboard.write([new ClipboardItem({'text/plain': Promise.resolve(value).then(text => new Blob([text], {type:'text/plain'}))})]);
      return;
    } catch (_) { /* Resolve the same source and try the text fallback. */ }
  }
  const text = await value;
  if (clipboard?.writeText) {
    try { await clipboard.writeText(text); return; } catch (_) {}
  }
  const focus = document.activeElement;
  const selection = window.getSelection();
  const ranges = selection ? Array.from({length: selection.rangeCount}, (_, i) => selection.getRangeAt(i).cloneRange()) : [];
  const textarea = document.createElement('textarea');
  textarea.value = text; textarea.style.cssText = 'position:fixed;left:-10000px;top:0;';
  document.body.append(textarea); textarea.focus(); textarea.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } finally {
    textarea.remove();
    if (focus && document.contains(focus)) focus.focus({preventScroll:true});
    if (selection) { selection.removeAllRanges(); ranges.forEach(range => selection.addRange(range)); }
  }
  if (!copied) { const error = new Error('瀏覽器拒絕自動複製'); error.copyText = text; throw error; }
}

function showFullCopyFallback(text) {
  let dialog = document.getElementById('fullCopyDialog');
  if (!dialog) {
    dialog = document.createElement('dialog'); dialog.id = 'fullCopyDialog'; dialog.className = 'explorer-copy-dialog';
    const title = document.createElement('h2'); title.textContent = '完整文件內容';
    const hint = document.createElement('p'); hint.textContent = '已選取完整內容，請按 ' + (IS_WIN ? 'Ctrl+C' : '⌘C') + ' 複製。';
    const textarea = document.createElement('textarea'); textarea.id = 'fullCopyTextarea'; textarea.readOnly = true; textarea.setAttribute('aria-label', '完整文件內容');
    dialog.append(title, hint, textarea, explorerButton('關閉', () => dialog.close())); document.body.append(dialog);
  }
  dialog.querySelector('textarea').value = text;
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('textarea').focus(); dialog.querySelector('textarea').select();
}

async function copyFullDocumentContent() {
  try {
    const content = documentSourceForCopy();
    await writeCompleteClipboard(content);
    showToast('已複製完整文件內容（包含未儲存修改）');
  } catch (error) {
    if (typeof error.copyText === 'string') {
      showFullCopyFallback(error.copyText); showToast('自動複製被拒絕，請在完整內容視窗按複製快捷鍵');
    } else showToast('❌ 複製失敗：' + error.message);
  }
}

function readerSelectionRoot() {
  if (currentFileType === 'markdown') return document.getElementById('mdRendered');
  if (currentFileType === 'json') return document.getElementById(jsonViewMode === 'tree' ? 'jsonTreeContainer' : jsonViewMode === 'grid' ? 'jsonGridContainer' : jsonViewMode === 'table' ? 'jsonTableContainer' : 'jsonTextarea');
  return null;
}

function installDocumentCopyShortcuts() {
  window.addEventListener('keydown', event => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || viewMode === 'grid' || !['markdown', 'json'].includes(currentFileType)) return;
    if (document.querySelector('dialog[open]') || event.target.id === 'scratchpadTextarea') return;
    if (event.shiftKey && event.key.toLowerCase() === 'c') {
      event.preventDefault(); event.stopImmediatePropagation(); copyFullDocumentContent(); return;
    }
    if (event.key.toLowerCase() !== 'a' || event.target.closest('input,textarea,select,[contenteditable="true"]')) return;
    const root = readerSelectionRoot();
    if (root instanceof HTMLTextAreaElement) { root.focus(); root.select(); event.preventDefault(); }
    else if (root) { const range = document.createRange(); range.selectNodeContents(root); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); event.preventDefault(); }
  }, true);
  document.addEventListener('copy', event => {
    if (viewMode === 'grid' || !['markdown', 'json'].includes(currentFileType) || document.querySelector('dialog[open]')) return;
    const input = event.target.closest('input,textarea,select,[contenteditable="true"]');
    if (input) {
      if (!(input.id === 'jsonTextarea' && currentJsonTruncated && input.selectionStart === 0 && input.selectionEnd === input.value.length)) return;
      event.preventDefault(); copyFullDocumentContent(); return;
    }
    const selection = window.getSelection(), root = readerSelectionRoot();
    let all = !selection?.toString();
    if (!all && root && selection.rangeCount) {
      const full = document.createRange(); full.selectNodeContents(root);
      const selected = selection.getRangeAt(0);
      all = selected.compareBoundaryPoints(Range.START_TO_START, full) === 0 && selected.compareBoundaryPoints(Range.END_TO_END, full) === 0;
    }
    if (!all) return;
    try {
      const content = documentSourceForCopy();
      event.preventDefault();
      if (typeof content === 'string' && event.clipboardData) event.clipboardData.setData('text/plain', content);
      else writeCompleteClipboard(content).then(() => showToast('已複製完整文件內容')).catch(error => {
        if (typeof error.copyText === 'string') showFullCopyFallback(error.copyText);
        else showToast('❌ 複製失敗：' + error.message);
      });
    } catch (_) {}
  });
}
