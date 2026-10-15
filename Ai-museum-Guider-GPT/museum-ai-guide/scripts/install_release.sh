#!/bin/sh
set -eu
if [ "$#" -ne 3 ]; then
  echo 'Usage: install_release.sh ARCHIVE EXPECTED_SHA256 INSTALL_ROOT' >&2
  exit 2
fi
# Invoke from an existing trusted checkout; never executes a script from an unverified archive.
script_root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
PYTHONPATH="$script_root/services/museum-ops" "${MUSEUM_PYTHON:-python3}" -m museum_ops install "$1" --sha256 "$2" --root "$3"
