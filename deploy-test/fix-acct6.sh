#!/bin/sh
docker exec mysql mysql -uroot -proot -e "UPDATE newapiprod.upstream_accounts SET needs_login=0, status=1 WHERE id=6 AND needs_login=1"
systemctl restart new-api-test
sleep 8
docker exec mysql mysql -uroot -proot -N -e "SELECT id,needs_login,status FROM newapiprod.upstream_accounts WHERE id=6"
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/api/status
