"""Exercise the local Caddy entry point with its own CA, without installing it."""
import http.client
import json
import os
import ssl
import sys
from pathlib import Path

origin = "https://localhost"
context = ssl.create_default_context(cafile=os.environ["CURL_CA_BUNDLE"])


def request(path, status, method="GET", headers=None, body=None, cached=False):
    conn = http.client.HTTPSConnection("localhost", context=context, timeout=5)
    try:
        conn.request(method, path, body, headers or {})
        response = conn.getresponse()
        assert response.status == status, (method, status, response.status)
        if status == 101:
            return
        policy = "public, max-age=31536000, immutable" if cached else "no-store"
        assert response.getheader("Cache-Control") == policy
        assert response.getheader("Referrer-Policy") == "no-referrer"
        assert response.getheader("X-Content-Type-Options") == "nosniff"
        csp = response.getheader("Content-Security-Policy")
        for rule in ("default-src 'none'", "worker-src 'self'", "wss://localhost",
                     "frame-ancestors 'none'", "require-trusted-types-for 'script'"):
            assert rule in csp
        if path.endswith(".wasm"):
            assert response.getheader("Content-Type") == "application/wasm"
        return response.read()
    finally:
        conn.close()


limits = json.loads(request("/v1/limits", 200))
assert not limits.get("p2pFile") and not limits.get("stun")
for line in Path(sys.argv[1]).read_text().splitlines():
    asset = line.split()[1]
    if asset.endswith((".js", ".css", ".wasm")):
        request("/" + asset, 200, cached=True)
request("/assets/missing-12345678.js", 404)
gone = request("/410.html", 200)
assert b"data-gone" in gone
for suffix in ("bad", "A" * 43, "bad/extra"):
    assert request("/r/" + suffix, 410) == gone

# The proxy must overwrite incoming forwarding headers and preserve Origin.
headers = {"Origin": "https://other.invalid", "Content-Type": "application/json",
           "X-Forwarded-Proto": "http", "X-Forwarded-For": "invalid"}
body = json.dumps({"joinVerifier": "A" * 43})
request("/v1/rooms", 403, "POST", headers, body)
headers["Origin"] = origin
room = json.loads(request("/v1/rooms", 200, "POST", headers, body))
invite = "/r/" + room["invite"]
request(invite, 200, "HEAD")
assert request(invite, 200) == request("/", 200)
ws = {"Connection": "Upgrade", "Upgrade": "websocket",
      "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="}
request("/v1/ws", 403, headers={**ws, "Origin": "https://other.invalid"})
request("/v1/ws", 101, headers={**ws, "Origin": origin})
print("PASS Caddy response headers, invitations, room creation and WebSocket origins")
