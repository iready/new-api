#!/usr/bin/env python
"""Rewrite the stored transport headers of Trae accounts to the SOLO shape.

The credential row keeps the headers the login flow generated at the time. A
Trae client version bump changes those headers, and the gateway refuses a plugin
step header that repeats a credential one — so the stored row has to move with
the code, otherwise the account keeps talking the old protocol.

Run once after upgrading the Trae plugin; new logins and refreshes write the new
shape by themselves.

    python deploy-test/sync-trae-headers.py [--write]
"""

import json
import os
import sys

import pymysql

APP_ID = "6eefa01c-1036-4c7e-9ca5-d891f63bfcd8"
IDE_VERSION = "0.1.52"
IDE_VERSION_CODE = "20260811"
DEVICE_BRAND = "PC"
PLATFORM = "windows"


def solo_headers(token, uid, device_id, machine_id):
    return {
        "X-App-Id": APP_ID,
        "X-App-Version": "default",
        "x-plugin-channel": "icube-ai",
        "x-ide-token": token,
        "X-Ide-Token": token,
        "X-Cloudide-Token": token,
        "Authorization": "Cloud-IDE-JWT " + token,
        "X-Uid": str(uid or ""),
        "Accept": "application/json",
        "User-Agent": "Trae/" + IDE_VERSION,
        "X-Ide-Version": IDE_VERSION,
        "X-Ide-Version-Code": IDE_VERSION_CODE,
        "X-App-Version-Code": IDE_VERSION_CODE,
        "X-Ide-Version-Type": "stable",
        "Request-Traffic-Type": "prod",
        "X-Device-Cpu": "Intel",
        "X-Device-Id": str(device_id),
        "X-Machine-Id": str(machine_id),
        "X-Device-Brand": DEVICE_BRAND,
        "X-Device-Type": PLATFORM,
        "X-Os-Version": PLATFORM,
    }


def main():
    write = "--write" in sys.argv
    connection = pymysql.connect(
        host=os.environ.get("SRC_HOST", "192.168.1.2"),
        port=int(os.environ.get("SRC_PORT", "3306")),
        user=os.environ.get("SRC_USER", "root"),
        password=os.environ.get("SRC_PASSWORD", "root"),
        database=os.environ.get("SRC_DB", "newapiprod"),
        charset="utf8mb4",
        autocommit=True,
    )
    changed = 0
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT id, account_id, credential FROM upstream_accounts WHERE plugin='trae'")
            rows = cursor.fetchall()
            for account_id, vendor_id, credential_text in rows:
                credential = json.loads(credential_text)
                data = credential.get("data") or {}
                token = str(data.get("token") or "")
                if not token:
                    print("skip account %s: no token" % account_id)
                    continue
                before = credential.get("headers") or {}
                credential["headers"] = solo_headers(
                    token,
                    data.get("uid") or vendor_id,
                    data.get("device_id") or "",
                    data.get("machine_id") or "",
                )
                was = before.get("X-Ide-Version") or before.get("x-ide-version-code") or "(none)"
                print(
                    "account %s (%s): %s -> %s"
                    % (account_id, vendor_id, was, IDE_VERSION)
                )
                if write:
                    cursor.execute(
                        "UPDATE upstream_accounts SET credential=%s WHERE id=%s",
                        (json.dumps(credential, ensure_ascii=False), account_id),
                    )
                changed += 1
    finally:
        connection.close()
    print("%d account(s) %s" % (changed, "updated" if write else "would change (dry run)"))


if __name__ == "__main__":
    main()
