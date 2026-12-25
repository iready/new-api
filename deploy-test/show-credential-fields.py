#!/usr/bin/env python
"""List the stored credential field names of one plugin's accounts.

Field names only: this shows which expiry fields a plugin actually keeps, which
differs per vendor, without printing any secret value.
"""

import json
import sys

import pymysql

PLUGIN = sys.argv[1] if len(sys.argv) > 1 else "workbuddy"

connection = pymysql.connect(
    host="192.168.1.2",
    port=3306,
    user="root",
    password="root",
    database="newapiprod",
    charset="utf8mb4",
)
try:
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT id, credential FROM upstream_accounts WHERE plugin=%s ORDER BY id",
            (PLUGIN,),
        )
        for account_id, credential_text in cursor.fetchall():
            try:
                data = json.loads(credential_text).get("data", {})
            except ValueError:
                data = {}
            print("account %-2s fields: %s" % (account_id, ", ".join(sorted(data.keys()))))
finally:
    connection.close()
