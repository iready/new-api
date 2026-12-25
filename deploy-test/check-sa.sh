#!/bin/sh
# Report the dashboard server address the test instance uses for vendor
# callbacks. Backticks are avoided: `key` is a reserved word in MySQL and needs
# quoting that survives the shell.
docker exec mysql mysql -uroot -proot -N -e \
  "SELECT value FROM newapiprod.options WHERE options.\`key\`='ServerAddress'" 2>/dev/null
echo "-- all options with Server in the name --"
docker exec mysql mysql -uroot -proot -N -e \
  "SELECT options.\`key\`, value FROM newapiprod.options WHERE options.\`key\` LIKE '%erver%'" 2>/dev/null
