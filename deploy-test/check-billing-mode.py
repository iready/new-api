#!/usr/bin/env python
"""Report the billing_mode coverage of the pool models.

HasModelBillingConfig accepts a model with a tiered_expr entry, so a model
missing here disappears from /v1/models even when a channel can serve it.
"""

import json
import sys

import pymysql

TARGETS = ["deepseek-v4.1-flash", "glm-5.4", "DeepSeek-V4-Pro", "kimi-k3", "hy4flash-free"]

connection = pymysql.connect(
    host="192.168.1.2", port=3306, user="root", password="root",
    database="newapiprod", charset="utf8mb4",
)
try:
    with connection.cursor() as cursor:
        cursor.execute("SELECT o.value FROM options o WHERE o.`key` = %s", ("billing_setting.billing_mode",))
        row = cursor.fetchone()
        mode = json.loads(row[0]) if row else {}
        print("billing_mode has %d entries" % len(mode))
        for model in TARGETS:
            print("  %-22s -> %s" % (model, mode.get(model, "MISSING")))
finally:
    connection.close()
