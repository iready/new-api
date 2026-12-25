#!/usr/bin/env python
"""Print the managed accounts whose model cooldowns are still active.

A cooldown row keeps an expiry per model; an expired entry is dead weight the
next parking write removes, so this view filters by the current clock instead
of listing raw JSON.
"""

import json
import os
import time

import pymysql


def main():
    now = int(time.time())
    connection = pymysql.connect(
        host=os.environ.get("SRC_HOST", "192.168.1.2"),
        port=int(os.environ.get("SRC_PORT", "3306")),
        user=os.environ.get("SRC_USER", "root"),
        password=os.environ.get("SRC_PASSWORD", "root"),
        database=os.environ.get("SRC_DB", "newapiprod"),
        charset="utf8mb4",
    )
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT id, plugin, label, status, needs_login, model_cooldowns "
                "FROM upstream_accounts ORDER BY id"
            )
            for account_id, plugin, label, status, needs_login, raw in cursor.fetchall():
                active = {}
                expired = 0
                if raw:
                    try:
                        parsed = json.loads(raw)
                    except ValueError:
                        parsed = {}
                    for model, until in parsed.items():
                        if int(until) > now:
                            active[model] = int(until) - now
                        else:
                            expired += 1
                state = "enabled" if status == 1 else "status=%d" % status
                if needs_login:
                    state += "+needs_login"
                detail = ", ".join(
                    "%s in %ds" % (model, seconds)
                    for model, seconds in sorted(active.items())
                )
                print(
                    "account %s [%s] %s %s | %s%s"
                    % (
                        account_id,
                        plugin,
                        label or "-",
                        state,
                        detail or "no active cooldown",
                        " (plus %d expired)" % expired if expired else "",
                    )
                )
    finally:
        connection.close()


if __name__ == "__main__":
    main()
