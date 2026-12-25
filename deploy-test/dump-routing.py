#!/usr/bin/env python
"""Dump the routing facts a handover document needs.

Prints channels with their groups and declared models, the account bindings of
plugin channels, and every token group in use, so the document records the
observed configuration instead of a remembered one.
"""

import json
import os
import time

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
    now = int(time.time())
    connection = pymysql.connect(**DB)
    try:
        with connection.cursor() as cursor:
            print("=== channels ===")
            cursor.execute(
                "SELECT id, name, type, status, priority, `group`, models, "
                "IFNULL(model_mapping,'') FROM channels ORDER BY priority DESC, id"
            )
            channels = cursor.fetchall()
            for cid, name, ctype, status, priority, group, models, mapping in channels:
                print(
                    "  %-3s %-16s type=%-3s status=%s prio=%-3s group=%s"
                    % (cid, name, ctype, status, priority, group)
                )
                print("      models: %s" % (models or "-"))
                if mapping:
                    print("      mapping: %s" % mapping.replace("\n", " "))

            print("\n=== plugin channels: bound accounts and their cooldowns ===")
            cursor.execute(
                "SELECT b.channel_id, b.account_id, u.plugin, u.status, u.needs_login, "
                "u.model_cooldowns FROM channel_upstream_accounts b "
                "JOIN upstream_accounts u ON u.id = b.account_id ORDER BY b.channel_id"
            )
            for channel_id, account_id, plugin, status, needs_login, raw in cursor.fetchall():
                blocked = []
                if needs_login:
                    blocked.append("needs_login")
                if status != 1:
                    blocked.append("status=%d" % status)
                if raw:
                    try:
                        cooldowns = json.loads(raw)
                    except ValueError:
                        cooldowns = {}
                    for model, until in cooldowns.items():
                        if int(until) > now:
                            blocked.append("%s cooling %dm" % (model, (int(until) - now) // 60))
                print(
                    "  channel %-3s -> account %-2s [%s]%s"
                    % (
                        channel_id,
                        account_id,
                        plugin,
                        " " + ", ".join(blocked) if blocked else "",
                    )
                )

            print("\n=== token groups ===")
            cursor.execute(
                "SELECT `group`, COUNT(*) n FROM tokens GROUP BY `group` ORDER BY n DESC"
            )
            for group, count in cursor.fetchall():
                print("  %-14s %d token(s)" % (group or "(empty)", count))

            print("\n=== active tokens ===")
            cursor.execute(
                "SELECT id, name, `group`, status, unlimited_quota, "
                "IFNULL(model_limits,'') FROM tokens WHERE status = 1 ORDER BY id"
            )
            for token_id, name, group, status, unlimited, limits in cursor.fetchall():
                print(
                    "  id=%-3s %-18s group=%-12s unlimited=%s limits=%s"
                    % (token_id, name or "-", group or "-", unlimited, limits or "-")
                )
    finally:
        connection.close()


if __name__ == "__main__":
    main()
