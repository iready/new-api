#!/usr/bin/env python
"""Report token and refresh-token lifetime of managed accounts.

Prints only whether a refresh token exists and how long each expiry has left;
the secrets themselves never reach the output.
"""

import json
import sys
import time

import pymysql

PLUGIN = sys.argv[1] if len(sys.argv) > 1 else "trae"

connection = pymysql.connect(
    host="192.168.1.2",
    port=3306,
    user="root",
    password="root",
    database="newapiprod",
    charset="utf8mb4",
)
try:
    now = int(time.time())
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT id, account_id, credential, expires_at, needs_login "
            "FROM upstream_accounts WHERE plugin=%s ORDER BY id",
            (PLUGIN,),
        )
        for account_id, vendor_id, credential_text, expires_at, needs_login in cursor.fetchall():
            try:
                data = json.loads(credential_text).get("data", {})
            except ValueError:
                data = {}
            token_left = int(expires_at or 0) - now
            refresh_left = int(data.get("refresh_expired_at") or 0) - now
            print(
                "account %-2s vendor=%-18s needs_login=%s token_left=%+ds refresh_left=%+ds has_refresh=%s"
                % (
                    account_id,
                    vendor_id,
                    needs_login,
                    token_left,
                    refresh_left,
                    bool(data.get("refresh_token") or data.get("refreshToken")),
                )
            )
finally:
    connection.close()
