#!/usr/bin/env python
"""Set or restore the local root password for UI probing.

    python deploy-test/probe-root-password.py save
    python deploy-test/probe-root-password.py restore

`save` prints the ORIGINAL hash (keep it), then stores the probe password.
`restore` reads the ORIGINAL hash from stdin.
"""

import sys

import pymysql

PROBE_HASH = "$2a$10$lKs8cmyRZj317e0jJ3TvMOsoDZKdwXpTERzozJtGUvMbLKx45Lgju"

connection = pymysql.connect(
    host="192.168.1.2", port=3306, user="root", password="root",
    database="newapiprod", charset="utf8mb4", autocommit=True,
)
try:
    action = sys.argv[1]
    with connection.cursor() as cursor:
        cursor.execute("SELECT password FROM users WHERE id = 1")
        original = cursor.fetchone()[0]
        if action == "save":
            print("ORIGINAL=" + original)
            cursor.execute("UPDATE users SET password = %s WHERE id = 1", (PROBE_HASH,))
            print("probe password active (TempProbe123!)")
        elif action == "restore":
            stored = sys.stdin.read().strip()
            if not stored:
                print("no hash on stdin")
                raise SystemExit(2)
            cursor.execute("UPDATE users SET password = %s WHERE id = 1", (stored,))
            print("root password restored")
        else:
            print("unknown action")
            raise SystemExit(2)
finally:
    connection.close()
