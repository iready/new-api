#!/usr/bin/env python
"""Report which models carry a SAVED billing expression vs only a built-in one.

ListModels treats a built-in as priced, so the drawer's unpriced warning must
use the same source of truth: `configured` fields in the pricing snapshot.
"""

import json

import pymysql

connection = pymysql.connect(
    host="192.168.1.2", port=3306, user="root", password="root",
    database="newapiprod", charset="utf8mb4",
)
try:
    with connection.cursor() as cursor:
        cursor.execute("SELECT o.value FROM options o WHERE o.`key` = %s", ("billing_setting.billing_expr",))
        row = cursor.fetchone()
        expr = json.loads(row[0]) if row else {}
        print("saved billing_expr: %d models" % len(expr))
        for name in sorted(expr.keys()):
            print("  ", name)
finally:
    connection.close()
