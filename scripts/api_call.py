"""Send a signed request to the MeetingRoom open API (HMAC-SHA256).

Run with the backend environment:
    uv run --project backend python scripts/api_call.py GET /api/v1/meetings \
        --key mrk_xxx --secret yyy
"""

from __future__ import annotations

import argparse
import json
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.security import sign  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Signed MeetingRoom API call")
    parser.add_argument("method")
    parser.add_argument("path", help="例如 /api/v1/meetings")
    parser.add_argument("--query", default="", help="不含 ? 的查询串，例如 status=active&limit=10")
    parser.add_argument("--body", default=None, help="JSON 字符串")
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--key", required=True)
    parser.add_argument("--secret", required=True)
    args = parser.parse_args()

    body = args.body.encode("utf-8") if args.body else b""
    timestamp = str(int(time.time()))
    nonce = secrets.token_urlsafe(12)
    signature = sign(args.secret, args.method, args.path, args.query, timestamp, nonce, body)

    url = args.base + args.path + (f"?{args.query}" if args.query else "")
    request = urllib.request.Request(url, data=body or None, method=args.method.upper())
    request.add_header("X-Api-Key", args.key)
    request.add_header("X-Timestamp", timestamp)
    request.add_header("X-Nonce", nonce)
    request.add_header("X-Signature", signature)
    if body:
        request.add_header("Content-Type", "application/json")

    try:
        with urllib.request.urlopen(request) as response:
            print(response.status)
            print(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        print(error.code)
        print(error.read().decode("utf-8"))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
