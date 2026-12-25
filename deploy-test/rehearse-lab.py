#!/usr/bin/env python
"""Rehearse the isolated-lab setup from the handover document.

Creates the trae-lab group, its ability row and a token, checks that the group
routes to the expected channel, then restores the original configuration. Run
it against any instance whose database you are willing to touch briefly; it
leaves the schema exactly as it found it.
"""

import hashlib
import sys

import pymysql

DB = dict(
    host="192.168.1.2",
    port=3306,
    user="root",
    password="root",
    database="newapiprod",
    charset="utf8mb4",
)

LAB_GROUP = "trae-lab"
LAB_MODEL = "deepseek-v4.1-flash"
LAB_CHANNEL = 15
LAB_TOKEN_NAME = "trae-lab-rehearsal"
LAB_PLAIN = "trae-lab-20261130"


def main():
    connection = pymysql.connect(**DB, autocommit=True)
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT `group` FROM channels WHERE id = %s", (LAB_CHANNEL,))
            row = cursor.fetchone()
            if row is None:
                print("channel %d does not exist" % LAB_CHANNEL)
                return 1
            original_group = row[0]
            print("channel %d original group: %r" % (LAB_CHANNEL, original_group))

            # 1. add the lab group to the channel
            # Literal interpolation: pymysql's %-formatting mangles the
            # comma-quote sequence inside CONCAT.
            cursor.execute(
                "UPDATE channels SET `group` = CONCAT(`group`, ',%s') WHERE id = %d"
                % (LAB_GROUP, LAB_CHANNEL)
            )
            # 2. route index row
            cursor.execute(
                "INSERT INTO abilities (`group`, model, channel_id, enabled, priority, weight) "
                "VALUES ('%s', '%s', %d, 1, 19, 0)" % (LAB_GROUP, LAB_MODEL, LAB_CHANNEL)
            )
            # 3. token that is pinned to the lab group
            hashed = hashlib.sha256(LAB_PLAIN.encode()).hexdigest()
            cursor.execute(
                "INSERT INTO tokens (user_id, `key`, status, name, created_time, accessed_time, "
                "expired_time, remain_quota, unlimited_quota, model_limits_enabled, allow_ips, "
                "used_quota, `group`) VALUES "
                "(1, %s, 1, %s, UNIX_TIMESTAMP(), UNIX_TIMESTAMP(), -1, 0, 1, 0, '', 0, %s)",
                (hashed, LAB_TOKEN_NAME, LAB_GROUP),
            )

            # 4. prove the group routes where the document claims
            cursor.execute(
                "SELECT a.channel_id, c.name FROM abilities a JOIN channels c ON c.id = a.channel_id "
                "WHERE a.`group` = %s AND a.model = %s AND a.enabled = 1",
                (LAB_GROUP, LAB_MODEL),
            )
            routed = cursor.fetchall()
            print("lab group routes to: %s" % (routed,))
            ok = len(routed) == 1 and routed[0][0] == LAB_CHANNEL
            print("routing check: %s" % ("OK" if ok else "MISMATCH"))

            cursor.execute("SELECT `group` FROM tokens WHERE name = %s", (LAB_TOKEN_NAME,))
            print("token group: %s" % (cursor.fetchone(),))

            # 5. restore
            cursor.execute("DELETE FROM abilities WHERE `group` = %s", (LAB_GROUP,))
            cursor.execute("UPDATE channels SET `group` = %s WHERE id = %s", (original_group, LAB_CHANNEL))
            cursor.execute("DELETE FROM tokens WHERE name = %s", (LAB_TOKEN_NAME,))
            print("restored")

            cursor.execute("SELECT `group` FROM channels WHERE id = %s", (LAB_CHANNEL,))
            print("channel %d group after restore: %r" % (LAB_CHANNEL, cursor.fetchone()[0]))
            return 0 if ok else 2
    finally:
        connection.close()


if __name__ == "__main__":
    sys.exit(main())
