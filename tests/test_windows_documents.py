"""Document actions and API tests. No test submits anything to a physical printer."""
import http.client
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from windows import document_actions
import server


class DocumentTests(unittest.TestCase):
    def test_html_isolated_and_cleaned(self):
        with tempfile.TemporaryDirectory() as parent:
            html = '<!doctype html><h1>Unsaved report</h1><script>window.test=1</script>'
            doc = document_actions.PrintDocument({'html': html}, parent)
            self.assertEqual((doc.root / doc.name).read_text(), html)
            self.assertTrue(doc.url.startswith('https://'))
            self.assertTrue(doc.host.endswith('.print.powerup.invalid'))
            folder = doc.root
            doc.close()
            self.assertFalse(folder.exists())

    def test_failed_job_leaves_no_temporary_directory(self):
        with tempfile.TemporaryDirectory() as parent:
            for request in ({'html': ''}, {'kind': 'unsupported'}, {'kind': 'pdf', 'path': '/missing/file.pdf'}):
                with self.assertRaises((ValueError, OSError)):
                    document_actions.PrintDocument(request, parent)
            self.assertEqual(list(Path(parent).iterdir()), [])

    @unittest.skipUnless(importlib.util.find_spec('PIL'), 'Pillow required for image conversion')
    def test_image_is_printable_png(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as parent:
            path = Path(parent) / 'cmyk.jpg'
            Image.new('CMYK', (40, 20)).save(path)
            doc = document_actions.PrintDocument({'kind': 'image', 'path': str(path)}, parent)
            self.assertTrue((doc.root / 'image.png').is_file())
            self.assertIn('image.png', (doc.root / doc.name).read_text())
            doc.close()

    def test_browser_uses_explicit_executable_and_one_file_uri_argument(self):
        with tempfile.TemporaryDirectory() as parent:
            path = Path(parent) / '報表 & name#1.html'
            path.write_text('<h1>Report</h1>', encoding='utf-8')
            executable = str(Path(parent) / 'browser.exe')
            with mock.patch.object(document_actions, 'default_browser_executable', return_value=executable), \
                    mock.patch.object(document_actions.subprocess, 'Popen') as start:
                document_actions.open_html_in_browser(str(path))
            self.assertEqual(start.call_args.args[0], [executable, path.resolve().as_uri()])
            self.assertNotIn('shell', start.call_args.kwargs)

    def test_non_html_never_launches_browser(self):
        with tempfile.TemporaryDirectory() as parent:
            path = Path(parent) / 'file.exe'
            path.write_text('not executable')
            with mock.patch.object(document_actions, 'default_browser_executable') as browser:
                with self.assertRaises(ValueError):
                    document_actions.open_html_in_browser(str(path))
                browser.assert_not_called()


class PrintApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = server.ReusableThreadingHTTPServer(('127.0.0.1', 0), server.ToolboxHandler)
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join()

    def post(self, data, token=True, origin=None):
        connection = http.client.HTTPConnection('127.0.0.1', self.http.server_port)
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['X-PowerUp-Token'] = server.SERVER_TOKEN
        if origin:
            headers['Origin'] = origin
        connection.request('POST', '/api/print-document', json.dumps(data), headers)
        response = connection.getresponse()
        status, result = response.status, json.loads(response.read())
        connection.close()
        return status, result

    def test_auth_and_origin_required_before_native_dispatch(self):
        with mock.patch.object(server, 'IS_WINDOWS', True), mock.patch.object(server, 'WINDOWS_PRINT_HANDLER') as handler:
            self.assertEqual(self.post({'html': '<h1>test</h1>'}, token=False)[0], 403)
            self.assertEqual(self.post({'html': '<h1>test</h1>'}, origin='https://untrusted.invalid')[0], 403)
            handler.assert_not_called()

    def test_html_job_dispatched_without_unrelated_fields(self):
        with mock.patch.object(server, 'IS_WINDOWS', True), mock.patch.object(server, 'WINDOWS_PRINT_HANDLER') as handler:
            status, result = self.post({'html': '<h1>test</h1>', 'title': 'report', 'command': 'not a command'})
            self.assertEqual(status, 200)
            self.assertTrue(result['queued'])
            handler.assert_called_once_with({'kind': 'html', 'html': '<h1>test</h1>', 'title': 'report'})

    def test_invalid_job_and_unavailable_shell(self):
        with mock.patch.object(server, 'IS_WINDOWS', True), mock.patch.object(server, 'WINDOWS_PRINT_HANDLER') as handler:
            self.assertEqual(self.post({'html': ''})[0], 400)
            self.assertEqual(self.post({'kind': 'script', 'html': 'bad'})[0], 400)
            handler.assert_not_called()
        with mock.patch.object(server, 'IS_WINDOWS', True), mock.patch.object(server, 'WINDOWS_PRINT_HANDLER', None):
            self.assertEqual(self.post({'html': 'test'})[0], 503)


if __name__ == '__main__':
    unittest.main()
