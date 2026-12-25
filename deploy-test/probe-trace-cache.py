#!/usr/bin/env python
"""Check whether the Trae SOLO channel reports prompt-cache hits.

Sends the same long prompt twice and prints the usage frame each time, then
repeats with a stable session header to see whether the vendor needs one to
serve from cache.
"""

import json
import os
import subprocess
import urllib.error
import urllib.request

BASE = "https://trae-api-cn.mchost.guru"
PATH = "/api/agent/v3/llm_utils_chat"
MODEL = "deepseek-v4.1-flash"

# A prompt long enough that a cache hit would be obvious in the token counts.
FILLER = "The quick brown fox jumps over the lazy dog. " * 4000
QUESTION = "Reply with exactly one word: ok"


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


def headers(data, extra=None):
    token = data["token"]
    base = {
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
    if extra:
        base.update(extra)
    return base


def ask(data, label, extra_headers=None, extra_body=None):
    body = {
        "function": "solo_work_lite",
        "stream": True,
        "config_name": MODEL,
        "model": MODEL,
        "messages": [
            {"role": "system", "content": [{"type": "text", "text": FILLER}]},
            {"role": "user", "content": [{"type": "text", "text": QUESTION}]},
        ],
        "parameters": {"max_tokens": 8},
        # long enough to cross any provider cache threshold
    }
    if extra_body:
        body.update(extra_body)
    request = urllib.request.Request(
        BASE + PATH,
        data=json.dumps(body).encode(),
        headers=headers(data, extra_headers),
        method="POST",
    )
    try:
        raw = urllib.request.urlopen(request, timeout=120).read().decode()
    except urllib.error.HTTPError as error:
        print("%-30s HTTP %s %s" % (label, error.code, error.read().decode()[:160]))
        return
    usage = None
    error_text = ""
    for line in raw.split("\n"):
        if not line.startswith("data:"):
            continue
        try:
            payload = json.loads(line[5:].strip())
        except ValueError:
            continue
        if payload.get("prompt_tokens") is not None:
            usage = payload
        if payload.get("code") and payload.get("message"):
            error_text = "%s %s" % (payload["code"], payload["message"])
    if usage:
        keep = {
            key: usage.get(key)
            for key in (
                "prompt_tokens",
                "completion_tokens",
                "cache_creation_input_tokens",
                "cache_read_input_tokens",
                "prompt_tokens_total",
                "cache_creation_input_tokens_total",
                "cache_read_input_tokens_total",
            )
        }
        print("%-30s %s" % (label, json.dumps(keep)))
    else:
        print("%-30s no usage frame %s" % (label, error_text[:120]))


def main():
    data = credential()
    print("prompt filler chars: %d" % len(FILLER))

    ask(data, "1 cold")
    ask(data, "2 same request again")

    session = {"X-Conversation-Id": "trae-probe-fixed-session-0001"}
    ask(data, "3 with session id (1st)", session)
    ask(data, "4 with session id (2nd)", session)

    ask(data, "5 body session_id (1st)", None, {"session_id": "trae-probe-body-0001"})
    ask(data, "6 body session_id (2nd)", None, {"session_id": "trae-probe-body-0001"})


if __name__ == "__main__":
    main()
