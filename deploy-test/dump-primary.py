#!/usr/bin/env python
"""Dump the primary newapiprod schema+data for the LAN test server.

The primary MySQL (192.168.1.2:3306) is only reachable from this machine, so
this script runs locally and writes one SQL file that the qc task uploads. The
output carries no CREATE DATABASE / USE statements, so it imports into any
target schema name.

Reads credentials from the environment so nothing is committed:
    SRC_HOST, SRC_PORT, SRC_USER, SRC_PASSWORD, SRC_DB
"""

import io
import os
import sys

import pymysql


def quote(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, bytes):
        return "x'" + value.hex() + "'"
    text = str(value)
    escaped = (
        text.replace("\\", "\\\\")
        .replace("'", "\\'")
        .replace("\n", "\\n")
        .replace("\r", "\\r")
        .replace("\x00", "\\0")
        .replace("\x1a", "\\Z")
    )
    return "'" + escaped + "'"


def main():
    host = os.environ.get("SRC_HOST", "192.168.1.2")
    port = int(os.environ.get("SRC_PORT", "3306"))
    user = os.environ.get("SRC_USER", "root")
    password = os.environ.get("SRC_PASSWORD", "root")
    database = os.environ.get("SRC_DB", "newapiprod")
    out_path = sys.argv[1] if len(sys.argv) > 1 else "build/newapiprod.sql"

    connection = pymysql.connect(
        host=host, port=port, user=user, password=password,
        database=database, charset="utf8mb4", autocommit=True,
    )
    try:
        with connection.cursor() as cursor:
            cursor.execute("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            cursor.execute("START TRANSACTION WITH CONSISTENT SNAPSHOT")
            cursor.execute(
                "SELECT TABLE_NAME FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA=%s AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
                (database,),
            )
            tables = [row[0] for row in cursor.fetchall()]

            statements = 0
            rows = 0
            with io.open(out_path, "w", encoding="utf-8", newline="\n") as out:
                out.write("SET NAMES utf8mb4;\n")
                out.write("SET FOREIGN_KEY_CHECKS=0;\n")
                for table in tables:
                    cursor.execute("SHOW CREATE TABLE `%s`" % table)
                    create_sql = cursor.fetchone()[1]
                    out.write("\nDROP TABLE IF EXISTS `%s`;\n" % table)
                    out.write(create_sql + ";\n")
                    statements += 1

                    cursor.execute("SELECT * FROM `%s`" % table)
                    columns = [description[0] for description in cursor.description]
                    column_list = ",".join("`%s`" % name for name in columns)
                    batch = []
                    for row in cursor.fetchall():
                        batch.append("(" + ",".join(quote(value) for value in row) + ")")
                        rows += 1
                        # Batch inserts keep the file small and the import fast
                        # without hitting max_allowed_packet on a 16 MB schema.
                        if len(batch) >= 200:
                            out.write(
                                "INSERT INTO `%s` (%s) VALUES %s;\n"
                                % (table, column_list, ",".join(batch))
                            )
                            batch = []
                    if batch:
                        out.write(
                            "INSERT INTO `%s` (%s) VALUES %s;\n"
                            % (table, column_list, ",".join(batch))
                        )
                out.write("\nSET FOREIGN_KEY_CHECKS=1;\n")

            cursor.execute("COMMIT")
            print("dumped %d tables, %d rows -> %s" % (statements, rows, out_path))
    finally:
        connection.close()


if __name__ == "__main__":
    main()
