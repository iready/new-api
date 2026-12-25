#!/usr/bin/env python
"""Check that the vendor's native tool history carries the conversation forward.

Feeds a completed tool call and its result in each candidate wire form, then
asks a question that only the result can answer. A form that the model
understands answers from the result; one it drops answers generically.
"""

import json
import os
import subprocess
import urllib.error
import urllib.request

BASE = "https://trae-api-cn.mchost.guru"
PATH = "/api/agent/v3/llm_utils_chat"
MODEL = "deepseek-v4.1-flash"

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "run_shell",
            "description": "Run a shell command",
            "parameters": json.dumps(
                {
                    "type": "object",
                    "properties": {"command": {"type": "string"}},
                    "required": ["command"],
                }
            ),
        },
    }
]

CALL = {
    "index": 0,
    "id": "call_probe_1",
    "type": "function",
    "function_call": {"name": "run_shell", "arguments": "{\"command\":\"ls /tmp\"}"},
}
RESULT = "apple.txt\nbanana.txt\ncherry.txt"
QUESTION = "How many files did the command return, and what was the second one? Answer in one short sentence."


def credential():
    qc = os.environ["QC"]
    result = subprocess.run(
        [qc, "db", "-name=ding",
         "-sql=SELECT credential FROM newapiprod.upstream_accounts WHERE id=4"],
        capture_output=True, text=True, encoding="utf-8",
    )
    text = result.stdout
    parsed = json.loads(text[text.find("["): text.rfind("]") + 1])
    return json.loads(parsed[0]["credential"])


def headers(cred):
    data = cred["data"]
    token = data["token"]
    return {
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
        "X-Machine-Id": str(data.get("machine_id")),
        "X-Device-Id": str(data.get("device_id")),
    }


def ask(cred, label, messages):
    body = {
        "function": "solo_work_lite",
        "stream": True,
        "config_name": MODEL,
        "model": MODEL,
        "tools": TOOLS,
        "messages": messages,
        "parameters": {"max_tokens": 200},
    }
    request = urllib.request.Request(
        BASE + PATH, data=json.dumps(body).encode(), headers=headers(cred), method="POST"
    )
    try:
        raw = urllib.request.urlopen(request, timeout=120).read().decode()
    except urllib.error.HTTPError as error:
        print("%-26s HTTP %s %s" % (label, error.code, error.read().decode()[:200]))
        return
    content = ""
    error = ""
    for line in raw.split("\n"):
        if not line.startswith("data:"):
            continue
        try:
            payload = json.loads(line[5:].strip())
        except ValueError:
            continue
        if "response" in payload and payload.get("response"):
            content += payload["response"]
        if payload.get("code") and payload.get("message"):
            error = "%s %s" % (payload["code"], payload["message"])
    print("%-26s -> %s" % (label, (content.strip() or error or "(no content)")[:200]))


def main():
    cred = credential()
    intro = [{"role": "user", "content": [{"type": "text", "text": "List files in /tmp using the tool."}]}]

    ask(cred, "1 tool role", intro + [
        {"role": "assistant", "content": [], "tool_calls": [CALL]},
        {"role": "tool", "tool_call_id": "call_probe_1",
         "content": [{"type": "text", "text": RESULT}]},
        {"role": "user", "content": [{"type": "text", "text": QUESTION}]},
    ])

    ask(cred, "2 tool role, name set", intro + [
        {"role": "assistant", "content": [], "tool_calls": [CALL]},
        {"role": "tool", "tool_call_id": "call_probe_1", "name": "run_shell",
         "content": [{"type": "text", "text": RESULT}]},
        {"role": "user", "content": [{"type": "text", "text": QUESTION}]},
    ])

    ask(cred, "3 user-role result", intro + [
        {"role": "assistant", "content": [], "tool_calls": [CALL]},
        {"role": "user", "content": [{"type": "text",
                                      "text": "Tool result of run_shell:\n" + RESULT}]},
        {"role": "user", "content": [{"type": "text", "text": QUESTION}]},
    ])

    ask(cred, "4 user-role, merged", intro + [
        {"role": "assistant", "content": [], "tool_calls": [CALL]},
        {"role": "user", "content": [{"type": "text",
                                      "text": "Tool result of run_shell:\n" + RESULT + "\n\n" + QUESTION}]},
    ])

    ask(cred, "5 control (no history)", [
        {"role": "user", "content": [{"type": "text", "text": QUESTION}]},
    ])


if __name__ == "__main__":
    main()
