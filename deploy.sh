#!/bin/bash
# 12/13/26  TS revised to suit bsved, modelled on blue-sky-video-editor's deploy.sh
#           (replaces backend/deploy.sh)
#
# Run on the server from a clone of the bsved repo:   ./deploy.sh
# Installs the sign-in/registration API and the subscription admin script into
# /var/www/html/scripts. (The Windows installer itself is built by GitHub Actions.)
#
# The entire script lives inside main(), which is only called on the last line.
# Bash therefore reads the whole file into memory before running anything, so
# the `git reset` below cannot corrupt this run by rewriting the file underneath
# the interpreter. If the reset changes deploy.sh itself, we re-exec the fresh
# copy once (guarded by BSVED_REEXEC) so the newest deploy steps apply on this
# same run — no need to scp deploy.sh to the server by hand.

set -e

# Refuse to be sourced. Under `source`, $0 is the interactive shell rather than
# this file, so the `exec` re-run below would replace the user's shell instead
# of re-running the deploy — the install steps would silently never happen.
# `set -e` would also leak into the interactive shell.
if [ "${BASH_SOURCE[0]}" != "$0" ]; then
    echo "❌ Don't source this script — run it:"
    echo "     ./deploy.sh        (or: bash deploy.sh)"
    return 1 2>/dev/null || exit 1
fi

main() {
    echo "--- Starting Deployment ---"

    SCRIPTS_DIR="/var/www/html/scripts"

    # 1. Sync the working tree to GitHub (the 'secret sauce' hard reset forces
    #    the server to match origin/main exactly, discarding local drift).
    git fetch origin main
    BEFORE=$(git rev-parse "HEAD:deploy.sh" 2>/dev/null || echo none)
    echo "Syncing code with GitHub (Force Reset)..."
    git reset --hard origin/main
    AFTER=$(git rev-parse "HEAD:deploy.sh" 2>/dev/null || echo none)

    # 2. If this sync updated deploy.sh, re-run the new version once so the
    #    latest deploy logic takes effect immediately.
    if [ "$BEFORE" != "$AFTER" ] && [ "${BSVED_REEXEC:-0}" != "1" ]; then
        echo "deploy.sh was updated — re-running the new version..."
        exec env BSVED_REEXEC=1 bash "$0" "$@"
    fi

    # 3. Preflight: fail fast with a clear message if a required tool is absent.
    MISSING=""
    for bin in git php; do
        command -v "$bin" >/dev/null 2>&1 || MISSING="$MISSING $bin"
    done
    if [ -n "$MISSING" ]; then
        echo "❌ Missing required tool(s):$MISSING"
        echo "   Install with:  sudo apt-get update && sudo apt-get install -y git php-cli php-mysql"
        exit 1
    fi

    # 4. Syntax-check before anything is installed, so a broken file never goes live.
    php -l backend/bsved_api.php
    php -l backend/app_subscriptions.php

    # 5. Install the backend into the web root. The desktop app posts to
    #    https://datacommlab.com/scripts/bsved_api.php.
    echo "Installing backend into $SCRIPTS_DIR ..."
    sudo install -d -m 755 "$SCRIPTS_DIR"
    sudo install -m 644 backend/bsved_api.php        "$SCRIPTS_DIR/"
    sudo install -m 644 backend/app_subscriptions.php "$SCRIPTS_DIR/"   # admin CLI: list | set (run with php)

    # 6. Reminders (the SQL needs a MySQL admin, so it is never run automatically).
    echo "Check:  curl -s -d action=nope https://datacommlab.com/scripts/bsved_api.php"
    echo "        (expect {\"ok\":false,\"error\":\"Unknown action.\"})"
    echo "One-time SQL, as a MySQL admin, from this folder:"
    echo "  sudo mysql bluesky < backend/bsved_tables.sql             # sign-in tables + grants"
    echo "  sudo mysql bluesky < backend/customers_name_columns.sql   # middle name, suffix, same-name number"
    echo "  sudo mysql bluesky < backend/apps_and_subscriptions.sql   # apps + app_subscriptions"

    echo "--------------------------------------"
    echo "✅ Deployment Successful at $(date)"
    echo "--------------------------------------"
}

main "$@"
