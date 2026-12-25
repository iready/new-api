#!/usr/bin/env python
"""Dump every frame of one Trae SOLO response to look for cache reporting.

The usage frame reports zeros, so this prints the whole stream: if the vendor
accounts for a cache hit anywhere, the field name shows up here.
"""

import json
import os
import subprocess
import urllib.request

BASE = "https://trae-api-cn.mchost.guru"
PATH = "/api/agent/v3/llm_utils_chat"
MODEL = "deepseek-v4.1-flash"
FILLER = "The quick brown fox jumps over the lazy dog. " * 4000


def credential():
    qc = os.environ["QC"]
    result = subprocess.run(
        [qc, "db", "-name=ding",
         "-sql=SELECT credential FROM newapiprod.upstream_accounts WHERE id=4"],
        capture_output=True, text=True, encoding="utf-8",
    )
    text = result.stdout
    parsed = json.loads(text[text.find("["): text.rfind("]") + 1])
    return json.loads(parsed[0]["credential"])["data"]


def main():
    data = credential()
    token = data["token"]
    headers = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
        "User-Agent": "Trae/0.1.52",
        "Authorization": "Cloud-IDE-JWT " + token,
        "X-Cloudide-Token": token,
        "X-Ide-Token": token,
        "X-Uid": str(data.get("uid") or ""),
        "X-App-Id": "6eefa01c-1036-4c7e-9ca5-d891f63bfcd8",
        "X-App-Version": "default",
        "X-Ide-Version": "0.1.52",
        "X-Ide-Version-Code": "20260811",
        "X-App-Version-Code": "20260811",
        "X-Ide-Version-Type": "stable",
        "X-Device-Type": "windows",
        "X-Os-Version": "Windows 11 Pro",
        "X-Device-Brand": "PC",
        "Request-Traffic-Type": "prod",
        "X-Machine-Id": str(data.get("machine_id") or ""),
        "X-Device-Id": str(data.get("device_id") or ""),
    }
    body = {
        "function": "solo_work_lite",
        "stream": True,
        "config_name": MODEL,
        "model": MODEL,
        "messages": [
            {"role": "system", "content": [{"type": "text", "text": FILLER}]},
            {"role": "user", "content": [{"type": "text", "text": "Reply with one word: ok"}]},
        ],
        "parameters": {"max_tokens": 8},
    }
    request = urllib.request.Request(
        BASE + PATH, data=json.dumps(body).encode(), headers=headers, method="POST"
    )
    raw = urllib.request.urlopen(request, timeout=180).read().decode()

    event = None
    for line in raw.split("\n"):
        line = line.strip()
        if not line:
            continue
        if line.startswith("event:"):
            event = line[6:].strip()
            continue
        if not line.startswith("data:"):
            continue
        payload_text = line[5:].strip()
        # Only show frames that carry counters or cache vocabulary.
        lowered = payload_text.lower()
        if any(word in lowered for word in ("token", "cache", "timing", "usage")):
            print("--- event=%s ---" % event)
            print(payload_text[:900])


if __name__ == "__main__":
    main()
