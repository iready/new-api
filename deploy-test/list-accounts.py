#!/usr/bin/env python
"""List the managed accounts of one plugin, newest first.

Used to tell whether a login actually stored a credential.
"""

import sys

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
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT id, account_id, IFNULL(label,''), needs_login, status, "
            "expires_at FROM upstream_accounts WHERE plugin=%s ORDER BY id",
            (PLUGIN,),
        )
        rows = cursor.fetchall()
        print("%s: %d account(s)" % (PLUGIN, len(rows)))
        for account_id, vendor_id, label, needs_login, status, expires_at in rows:
            print(
                "  id=%-3s vendor=%-20s label=%-10s needs_login=%s status=%s expires=%s"
                % (account_id, vendor_id, label, needs_login, status, expires_at)
            )
finally:
    connection.close()
