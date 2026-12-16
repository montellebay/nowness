#!/bin/sh
# Sets the app version to today's date (Pacific), adding .2, .3 … for more releases the same day.
# Updates js/version.js, version.json and the service worker cache name together.
set -e
cd "$(dirname "$0")/.."
today=$(TZ=America/Los_Angeles date +%Y.%m.%d)
current=$(sed -n "s/.*VERSION = '\(.*\)'.*/\1/p" js/version.js)
case "$current" in
  "$today") v="$today.2" ;;
  "$today".*) n=${current##*.}; v="$today.$((n + 1))" ;;
  *) v="$today" ;;
esac
printf "export const VERSION = '%s';\n" "$v" > js/version.js
printf '{ "version": "%s" }\n' "$v" > version.json
sed -i.bak "s/^const CACHE = .*/const CACHE = 'nowness-$v';/" sw.js && rm -f sw.js.bak
echo "$v"
