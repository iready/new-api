#!/usr/bin/env python
"""Print the ServerAddress of the given instance database.

`key` is a reserved word, so the column is referenced with an explicit alias to
keep the query readable from any client.
"""

import sys

import pymysql

HOST = sys.argv[1] if len(sys.argv) > 1 else "192.168.1.2"
DB = sys.argv[2] if len(sys.argv) > 2 else "newapiprod"

connection = pymysql.connect(
    host=HOST, port=3306, user="root", password="root", database=DB, charset="utf8mb4"
)
try:
    with connection.cursor() as cursor:
        cursor.execute("SELECT o.value FROM options o WHERE o.`key` = 'ServerAddress'")
        row = cursor.fetchone()
        print("%s/%s ServerAddress = %r" % (HOST, DB, row[0] if row else None))
finally:
    connection.close()
