#!/usr/bin/env python
"""Report the open items the handover document tracks.

Each check prints one fact with its evidence so the document states the current
state rather than a remembered one.
"""

import json
import time

import pymysql

DB = dict(
    host="192.168.1.2",
    port=3306,
    user="root",
    password="root",
    database="newapiprod",
    charset="utf8mb4",
)


def main():
    now = int(time.time())
    connection = pymysql.connect(**DB)
    try:
        with connection.cursor() as cursor:
            print("== trae channels ==")
            cursor.execute(
                "SELECT id, name, status, `group`, models FROM channels WHERE id IN (14, 15)"
            )
            for row in cursor.fetchall():
                print("   id=%s %s status=%s group=%s models=%s" % row)

            print("== default group, deepseek-v4.1-flash, plugin channels ==")
            cursor.execute(
                "SELECT a.channel_id, c.name, c.status, a.priority "
                "FROM abilities a JOIN channels c ON c.id = a.channel_id "
                "WHERE a.`group` = 'default' AND a.model = 'deepseek-v4.1-flash' "
                "AND c.type = 61 ORDER BY a.priority DESC"
            )
            rows = cursor.fetchall()
            live = [row for row in rows if row[2] == 1]
            for channel_id, name, status, priority in rows:
                print(
                    "   channel %-3s %-16s status=%s prio=%s %s"
                    % (channel_id, name, status, priority, "LIVE" if status == 1 else "OFF")
                )
            print("   live plugin channels: %d" % len(live))

            print("== accounts: model cooldowns still active ==")
            cursor.execute(
                "SELECT id, plugin, model_cooldowns FROM upstream_accounts ORDER BY id"
            )
            for account_id, plugin, raw in cursor.fetchall():
                active = {}
                if raw:
                    try:
                        parsed = json.loads(raw)
                    except ValueError:
                        parsed = {}
                    active = {
                        model: int(until) - now
                        for model, until in parsed.items()
                        if int(until) > now
                    }
                print(
                    "   account %s [%s] %s"
                    % (
                        account_id,
                        plugin,
                        ", ".join("%s %dm" % (m, s // 60) for m, s in sorted(active.items()))
                        or "no active cooldown",
                    )
                )
    finally:
        connection.close()


if __name__ == "__main__":
    main()
