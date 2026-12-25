#!/bin/sh
# Point the test instance's dashboard address at itself, so a vendor callback
# returns to this instance instead of the development machine it was imported
# from. Trae only redirects to <origin>/authorize.
set -e
docker exec mysql mysql -uroot -proot newapiprod -e \
  "UPDATE newapiprod.options SET value='http://192.168.10.20:3000' WHERE options.\`key\`='ServerAddress'" 2>/dev/null
echo "-- now --"
docker exec mysql mysql -uroot -proot -N -e \
  "SELECT value FROM newapiprod.options WHERE options.\`key\`='ServerAddress'" 2>/dev/null
echo "-- restart to reload the option --"
systemctl restart new-api-test
sleep 6
curl -s -o /dev/null -w "status=%{http_code}\n" http://127.0.0.1:3000/api/status
echo "-- callback route reachable (expect the login-failed page, not 404) --"
curl -s -o /dev/null -w "authorize=%{http_code}\n" "http://127.0.0.1:3000/authorize?login_trace_id=probe"
