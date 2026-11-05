#!/bin/sh
set -e

# Docker creates a missing bind mount as root, which the app could not write to.
# Started with --user there is nothing to change, and no right to change it.
if [ "$(id -u)" = 0 ]; then
  find "${DATA_DIR:-/data}" ! -user node -exec chown -h node:node {} +
  exec setpriv --reuid=node --regid=node --init-groups --no-new-privs -- "$@"
fi

exec "$@"
