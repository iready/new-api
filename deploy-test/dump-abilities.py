#!/usr/bin/env python
"""Show, per group and model, which enabled channels can serve it.

This is the view an operator needs when a request answers "every bound account
is cooling down": it pairs the routing table with each channel's switch state
so the missing capacity is visible.
"""

import os

import pymysql

DB = dict(
    host=os.environ.get("SRC_HOST", "192.168.1.2"),
    port=int(os.environ.get("SRC_PORT", "3306")),
    user=os.environ.get("SRC_USER", "root"),
    password=os.environ.get("SRC_PASSWORD", "root"),
    database=os.environ.get("SRC_DB", "newapiprod"),
    charset="utf8mb4",
)


def main():
    connection = pymysql.connect(**DB)
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT a.`group`, a.model, a.channel_id, c.name, c.status, c.type, a.priority, a.enabled "
                "FROM abilities a JOIN channels c ON c.id = a.channel_id "
                "ORDER BY a.`group`, a.model, a.priority DESC"
            )
            rows = cursor.fetchall()
            current = None
            for group, model, channel_id, name, status, ctype, priority, enabled in rows:
                key = (group, model)
                if key != current:
                    current = key
                    print("\n[group=%s model=%s]" % (group, model))
                live = "enabled" if enabled == 1 and status == 1 else "OFF"
                print(
                    "    channel %-3s %-16s type=%-3s prio=%-3s %s"
                    % (channel_id, name, ctype, priority, live)
                )
    finally:
        connection.close()


if __name__ == "__main__":
    main()
