#!/usr/bin/env python
"""Show every active token and user with the group each one resolves to.

A token group scopes which abilities a key can reach. An empty token group
falls back to the user's group, and an empty user group falls back to
"default", so a key can silently miss a named pool.
"""

import pymysql

connection = pymysql.connect(
    host="192.168.1.2", port=3306, user="root", password="root",
    database="newapiprod", charset="utf8mb4",
)
try:
    with connection.cursor() as cursor:
        cursor.execute("SELECT id, username, `group` FROM users ORDER BY id")
        print("== users ==")
        for user_id, username, group in cursor.fetchall():
            print("  user %-2s %-12s group=%r" % (user_id, username, group))

        cursor.execute(
            "SELECT id, name, `group`, auto_groups, user_id, status FROM tokens ORDER BY id"
        )
        print("\n== tokens ==")
        for token_id, name, group, auto_groups, user_id, status in cursor.fetchall():
            print(
                "  token %-2s %-16s group=%-12r auto_groups=%-10r user=%s status=%s"
                % (token_id, name or "-", group, auto_groups, user_id, status)
            )
finally:
    connection.close()
