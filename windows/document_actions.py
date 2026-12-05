"""Windows document actions; no user-controlled values are passed to a shell."""
import ctypes
import html
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import uuid


def default_browser_executable():
    """Resolve the current user's HTTPS browser, independently of .html associations."""
    from ctypes import wintypes
    query = ctypes.WinDLL("shlwapi", use_last_error=True).AssocQueryStringW
    query.argtypes = [wintypes.DWORD, ctypes.c_int, wintypes.LPCWSTR, wintypes.LPCWSTR,
                      wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    query.restype = ctypes.c_long
    for scheme in ("https", "http"):
        buffer = ctypes.create_unicode_buffer(32768)
        size = wintypes.DWORD(len(buffer))
        # ASSOCF_IS_PROTOCOL maps through current-user defaults; ASSOCSTR_EXECUTABLE = 2.
        if query(0x1000, 2, scheme, "open", buffer, ctypes.byref(size)) == 0:
            executable = buffer.value.strip().strip('"')
            own_apps = ("poweruptoolbox.exe", "mactoolbox.exe")
            if (os.path.isabs(executable) and os.path.isfile(executable) and executable.lower().endswith(".exe")
                    and Path(executable).name.lower() not in own_apps):
                return executable
    raise RuntimeError("找不到系統預設瀏覽器，請先在 Windows 設定中指定")


def open_html_in_browser(path, record_path=None):
    target = Path(path).resolve(strict=True)
    if target.suffix.lower() not in (".html", ".htm", ".xhtml") or not target.is_file():
        raise ValueError("僅支援 HTML 檔案")
    executable = default_browser_executable()
    command = [executable, target.as_uri()]
    if record_path:
        record_event(record_path, {"event": "browser", "command": command})
    else:
        subprocess.Popen(command, cwd=str(Path(executable).parent), close_fds=True)


def record_event(path, event):
    with open(path, "a", encoding="utf-8") as output:
        output.write(json.dumps(event, ensure_ascii=False) + "\n")


class PrintDocument:
    """One temporary, isolated virtual-host directory; holds no application bridge."""
    def __init__(self, request, data_dir):
        self.directory = tempfile.TemporaryDirectory(prefix="print-", dir=data_dir)
        self.root = Path(self.directory.name)
        self.host = uuid.uuid4().hex + ".print.powerup.invalid"
        self.kind = request.get("kind", "html")
        self.title = str(request.get("title") or "文件")[:200]
        try:
            if self.kind == "pdf":
                self.name = "document.pdf"
                shutil.copyfile(request["path"], self.root / self.name)
            elif self.kind == "image":
                from PIL import Image, ImageOps
                with Image.open(request["path"]) as image:
                    picture = ImageOps.exif_transpose(image)
                    if picture.mode not in ("RGB", "RGBA", "L", "LA", "P"):
                        picture = picture.convert("RGB")
                    picture.save(self.root / "image.png", format="PNG")
                self.name = "document.html"
                document = ('<!doctype html><html><head><meta charset="utf-8"><title>' +
                            html.escape(self.title) + '</title><style>@page{margin:12mm}'
                            'body{margin:0;background:white}img{max-width:100%;max-height:94vh;object-fit:contain}'
                            '</style></head><body><img src="image.png" alt=""></body></html>')
                (self.root / self.name).write_text(document, encoding="utf-8")
            elif self.kind == "html":
                document = request.get("html")
                if not isinstance(document, str) or not document.strip():
                    raise ValueError("沒有可列印的內容")
                if len(document.encode("utf-8")) > 32 * 1024 * 1024:
                    raise ValueError("文件太大，請縮小列印範圍或在預設瀏覽器列印")
                self.name = "document.html"
                (self.root / self.name).write_text(document, encoding="utf-8")
            else:
                raise ValueError("不支援此列印格式")
        except Exception:
            self.close()
            raise
        self.url = "https://" + self.host + "/" + self.name

    def close(self):
        self.directory.cleanup()


def show_print_preview(document, owner, environment, log, record_path=None):
    """UI-thread only. Share the existing proxy policy, but never the app's JS bridge/origin."""
    from System import Action
    from System.Windows.Forms import DockStyle, Form, MessageBox
    from Microsoft.Web.WebView2.WinForms import WebView2
    from Microsoft.Web.WebView2.Core import CoreWebView2HostResourceAccessKind, CoreWebView2PrintDialogKind

    form = Form()
    form.Text = "列印預覽 — " + document.title
    form.Width, form.Height = 960, 900
    view = WebView2()
    view.Dock = DockStyle.Fill
    form.Controls.Add(view)
    state = {"shown": False, "closed": False}

    def error(message):
        log("print preview failed:", message)
        if record_path:
            record_event(record_path, {"event": "error", "message": str(message)})
        else:
            MessageBox.Show("無法準備列印：" + str(message), "PowerUp Toolbox")
        form.Close()

    def show_dialog():
        if state["closed"] or state["shown"]:
            return
        state["shown"] = True
        try:
            core = view.CoreWebView2
            if record_path:
                record_event(record_path, {"event": "ready", "kind": document.kind, "url": document.url,
                                           "system_print_ui_available": hasattr(core, "ShowPrintUI")})
            else:
                core.ShowPrintUI(CoreWebView2PrintDialogKind.System)
        except Exception as exc:
            error(exc)

    def block_navigation(sender, args):
        from urllib.parse import urlsplit
        uri = str(args.Uri)
        parts = urlsplit(uri)
        if uri != "about:blank" and not (parts.scheme == "https" and parts.netloc == document.host and
                                         parts.path == "/" + document.name):
            args.Cancel = True

    def block_popup(sender, args):
        args.Handled = True

    def ready_message(sender, args):
        try:
            if str(args.TryGetWebMessageAsString()) == "toolbox-print-ready" and str(sender.Source).split("#", 1)[0] == document.url:
                form.BeginInvoke(Action(show_dialog))
        except Exception as exc:
            log("print readiness message ignored:", repr(exc))

    def loaded(sender, args):
        if str(sender.Source).split("#", 1)[0] != document.url:
            return
        if not args.IsSuccess:
            error(str(args.WebErrorStatus))
            return
        if document.kind == "pdf":
            form.BeginInvoke(Action(show_dialog))
        else:
            sender.ExecuteScriptAsync("""Promise.race([
              Promise.all([document.fonts.ready, ...Array.from(document.images, image => image.complete ?
                Promise.resolve() : new Promise(resolve => {
                  image.addEventListener('load', resolve, {once:true});
                  image.addEventListener('error', resolve, {once:true});
                }))]), new Promise(resolve => setTimeout(resolve, 8000))
            ]).then(() => window.chrome.webview.postMessage('toolbox-print-ready'));""")

    def initialized(sender, args):
        try:
            if not args.IsSuccess:
                raise RuntimeError(str(args.InitializationException))
            core = sender.CoreWebView2
            core.Settings.AreDevToolsEnabled = False
            core.Settings.AreDefaultContextMenusEnabled = False
            core.SetVirtualHostNameToFolderMapping(document.host, str(document.root), CoreWebView2HostResourceAccessKind.Deny)
            core.NavigationStarting += block_navigation
            core.NewWindowRequested += block_popup
            def block_scheme(sender, args):
                args.Cancel = True
            try:
                core.LaunchingExternalUriScheme += block_scheme
            except AttributeError:
                pass
            core.WebMessageReceived += ready_message
            core.NavigationCompleted += loaded
            core.Navigate(document.url)
        except Exception as exc:
            error(exc)

    def closed(sender, args):
        state["closed"] = True
        view.Dispose()
        try:
            document.close()
        except OSError as exc:
            log("print temporary files still in use:", repr(exc))

    view.CoreWebView2InitializationCompleted += initialized
    form.FormClosed += closed
    form.Show(owner)
    view.EnsureCoreWebView2Async(environment)
    return form
