#!/bin/bash
# Run on the server from a clone of the bsved repo:  git pull && sudo bash backend/deploy.sh
set -e
cd "$(dirname "$0")"
php -l bsved_api.php
install -m 0644 bsved_api.php /var/www/html/scripts/bsved_api.php
echo "Installed /var/www/html/scripts/bsved_api.php"
echo "Check:  curl -s -d action=nope https://datacommlab.com/scripts/bsved_api.php   (expect {\"ok\":false,\"error\":\"Unknown action.\"})"
echo "If it answers 'could not complete', the DB user can't CREATE TABLE: run backend/bsved_tables.sql in MySQL once."
