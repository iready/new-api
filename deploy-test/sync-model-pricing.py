#!/usr/bin/env python
"""Apply the basellm official tiered pricing to one model via the sync data.

Mirrors what the pricing-sync UI does after a fetch: take the upstream entry for
the model from the chosen price source, then PATCH the model's pricing.

    python deploy-test/sync-model-pricing.py <model> [upstream-id]
"""

import json
import sys
import urllib.request

BASE = "http://127.0.0.1:3001"
UPSTREAM_ID = sys.argv[2] if len(sys.argv) > 2 else "-100"
MODEL = sys.argv[1] if len(sys.argv) > 1 else "kimi-k3"

login_data = json.dumps({"username": "admin", "password": "TempProbe123!"}).encode()
login_req = urllib.request.Request(
    BASE + "/api/user/login", data=login_data,
    headers={"Content-Type": "application/json"}, method="POST")
with urllib.request.urlopen(login_req, timeout=15) as resp:
    token = json.loads(resp.read())["data"]["access_token"]

fetch_data = json.dumps({
    "upstreams": [{
        "id": int(UPSTREAM_ID),
        "name": "官方倍率预设",
        "base_url": "https://basellm.github.io",
        "endpoint": "/llm-metadata/api/newapi/ratio_config-v1-base.json",
    }],
    "timeout": 60,
}).encode()
fetch_req = urllib.request.Request(
    BASE + "/api/ratio_sync/fetch", data=fetch_data,
    headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
    method="POST")
with urllib.request.urlopen(fetch_req, timeout=120) as resp:
    prices = json.loads(resp.read())["data"]["prices"]

entry = prices.get(MODEL)
if not entry:
    print("%s: no upstream pricing found in this source" % MODEL)
    raise SystemExit(1)

upstream_key = "%s(%s)" % ("官方倍率预设", UPSTREAM_ID)
# Response shape A (newer): {current, upstreams:{<source>:{field:value,...}}}
upstreams = entry.get("upstreams", {})
source_cfg = upstreams.get(upstream_key)
if source_cfg and isinstance(source_cfg, dict) and source_cfg.get("billing_expr"):
    expr = source_cfg["billing_expr"]
    mode = source_cfg.get("billing_mode", "tiered_expr")
else:
    # Response shape B (per-field): {field:{upstreams:{<source>:value}}}
    expr_entry = entry.get("billing_expr") or {}
    mode_entry = entry.get("billing_mode") or {}
    expr = expr_entry.get("upstreams", {}).get(upstream_key)
    mode = mode_entry.get("upstreams", {}).get(upstream_key)
    if not expr:
        ratio = entry.get("model_ratio", {}).get("upstreams", {}).get(upstream_key)
        completion = entry.get("completion_ratio", {}).get("upstreams", {}).get(upstream_key)
        if ratio is None:
            print("%s: upstream has no usable pricing fields (keys: %s)"
                  % (MODEL, list(entry.keys())))
            raise SystemExit(1)
        expr = 'tier("standard", p * %s + c * %s)' % (ratio, completion or ratio * 2)
        mode = "tiered_expr"
        print("built expr from ratios: %s" % expr[:90])
print("source expr: %s" % expr[:90])

snap_req = urllib.request.Request(
    BASE + "/api/option/model_pricing?model=" + MODEL,
    headers={"Authorization": "Bearer " + token})
with urllib.request.urlopen(snap_req, timeout=15) as resp:
    entry_version = json.loads(resp.read())["data"]["entries"][0]["version"]

change = {"changes": [{
    "model_name": MODEL,
    "expected_version": entry_version,
    "pricing": {
        "billing_setting.billing_mode": mode,
        "billing_setting.billing_expr": expr,
    },
}]}
patch_req = urllib.request.Request(
    BASE + "/api/option/model_pricing", data=json.dumps(change).encode(),
    headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
    method="PATCH")
with urllib.request.urlopen(patch_req, timeout=15) as resp:
    result = json.loads(resp.read())
print("PATCH:", result["data"])
