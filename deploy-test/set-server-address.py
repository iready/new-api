#!/usr/bin/env python
"""Set the dashboard ServerAddress of one instance database.

    python deploy-test/set-server-address.py <origin> [db-host]

The address must be the origin a browser uses to reach that instance: vendor
logins redirect the browser back to <origin>/authorize.
"""

import sys

import pymysql

if len(sys.argv) < 2:
    print("usage: set-server-address.py <origin> [db-host]")
    raise SystemExit(2)

origin = sys.argv[1].strip().rstrip("/")
host = sys.argv[2] if len(sys.argv) > 2 else "192.168.1.2"
if not origin.startswith("http://") and not origin.startswith("https://"):
    print("the address must start with http:// or https://")
    raise SystemExit(2)

connection = pymysql.connect(
    host=host, port=3306, user="root", password="root",
    database="newapiprod", charset="utf8mb4", autocommit=True,
)
try:
    with connection.cursor() as cursor:
        cursor.execute("SELECT COUNT(*) FROM options o WHERE o.`key` = 'ServerAddress'")
        exists = cursor.fetchone()[0] > 0
        if exists:
            cursor.execute(
                "UPDATE options o SET o.value = %s WHERE o.`key` = 'ServerAddress'",
                (origin,),
            )
        else:
            cursor.execute(
                "INSERT INTO options (options.`key`, value) VALUES ('ServerAddress', %s)",
                (origin,),
            )
        cursor.execute("SELECT o.value FROM options o WHERE o.`key` = 'ServerAddress'")
        print("%s/newapiprod ServerAddress = %r" % (host, cursor.fetchone()[0]))
        print("callback: %s/authorize" % origin)
finally:
    connection.close()
