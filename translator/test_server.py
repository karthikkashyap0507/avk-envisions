"""Tests for server.py, with a stand-in for the model.

    python -m unittest translator/test_server.py     (from the repo root)

Needs neither the model nor its packages: what is tested is the HTTP layer -
that work the website stopped waiting for is kept for its retry, and that a
request whose sender has gone is not translated for nobody.
"""

from __future__ import annotations

import http.client
import json
import os
import socket
import sys
import threading
import time
import types
import unittest
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


class FakeTranslator:
    """Records every sentence it is asked for; each batch takes `delay` seconds."""

    def __init__(self) -> None:
        self.calls: list = []
        self.delay = 0.0

    def translate(self, sentences, batch_size=8):
        self.calls.append(list(sentences))
        time.sleep(self.delay)
        return [f"ಕ {s}" for s in sentences]


# server.py imports the real engine at the top; give it a stand-in instead.
sys.modules.setdefault("engine", types.SimpleNamespace(KannadaTranslator=object))
import server  # noqa: E402


class ServerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.fake = FakeTranslator()
        server._translator = self.fake
        server._cache.clear()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()

    def post(self, texts, timeout=10.0):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        connection.request("POST", "/translate", json.dumps({"texts": texts}), {"Content-Type": "application/json"})
        response = connection.getresponse()
        return response.status, json.loads(response.read())

    def post_and_hang_up(self, texts, after: float) -> None:
        """Send a request, then close the connection without reading the answer."""
        body = json.dumps({"texts": texts}).encode()
        sock = socket.create_connection(("127.0.0.1", self.port))
        sock.sendall(
            b"POST /translate HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n"
            + f"Content-Length: {len(body)}\r\n\r\n".encode() + body)
        time.sleep(after)
        sock.close()

    def test_translates_in_order(self) -> None:
        status, payload = self.post(["One.", "Two."])
        self.assertEqual(status, 200)
        self.assertEqual(payload["translations"], ["ಕ One.", "ಕ Two."])

    def test_answers_a_repeat_from_the_cache(self) -> None:
        self.post(["One.", "Two."])
        status, payload = self.post(["Two.", "Three."])
        self.assertEqual(status, 200)
        self.assertEqual(payload["translations"], ["ಕ Two.", "ಕ Three."])
        self.assertEqual(self.fake.calls, [["One.", "Two."], ["Three."]])

    def test_keeps_a_batch_whose_client_left_for_the_retry(self) -> None:
        # The website gives up while the batch is still being translated...
        self.fake.delay = 0.6
        self.post_and_hang_up(["Slow one.", "Slow two."], after=0.2)
        # ...and asks again. The retry waits for the first to finish, then is
        # answered from what it produced, without translating anything again.
        status, payload = self.post(["Slow one.", "Slow two."])
        self.assertEqual(status, 200)
        self.assertEqual(payload["translations"], ["ಕ Slow one.", "ಕ Slow two."])
        self.assertEqual(self.fake.calls, [["Slow one.", "Slow two."]])

    def test_skips_a_queued_request_whose_client_left(self) -> None:
        self.fake.delay = 0.6
        busy = threading.Thread(target=self.post, args=(["Long."],))
        busy.start()
        time.sleep(0.1)
        # Queued behind "Long.", and abandoned before its turn comes.
        self.post_and_hang_up(["Never wanted."], after=0.1)
        busy.join()
        time.sleep(0.2)
        self.assertEqual(self.fake.calls, [["Long."]])

    def test_the_cache_stays_bounded(self) -> None:
        old = server.CACHE_SIZE
        server.CACHE_SIZE = 3
        try:
            self.post(["a.", "b.", "c.", "d.", "e."])
            self.assertEqual(list(server._cache), ["c.", "d.", "e."])
        finally:
            server.CACHE_SIZE = old

    def test_refuses_a_malformed_request(self) -> None:
        status, payload = self.post("not a list")  # type: ignore[arg-type]
        self.assertEqual(status, 400)
        self.assertIn("texts", payload["error"])

    def test_reports_a_translation_failure(self) -> None:
        def broken(sentences, batch_size=8):
            raise RuntimeError("boom")

        self.fake.translate = broken  # type: ignore[method-assign]
        status, payload = self.post(["One."])
        self.assertEqual(status, 500)
        self.assertIn("boom", payload["error"])


if __name__ == "__main__":
    unittest.main()
