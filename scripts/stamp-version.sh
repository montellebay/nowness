#!/bin/sh
# Writes the version into the copy that is about to be published. GitHub runs it after each merge to main; nobody runs it by hand,
# and the numbers are never committed, so two pull requests never clash over them.
# The version is the merge's day (Pacific), then .2, .3 … for the later merges of that day: 2026.12.24, 2026.12.24.2 …
# The same commit always gets the same number. Needs the full history of main.
set -e
cd "$(dirname "$0")/.."
export TZ=America/Los_Angeles
days=$(git log --first-parent --format=%cd --date=format-local:%Y.%m.%d)
day=$(echo "$days" | head -n 1)
n=$(echo "$days" | grep -cxF "$day")
[ "$n" = 1 ] && v="$day" || v="$day.$n"
cat > js/version.js <<END
export const VERSION = '$v';
END
echo "{ \"version\": \"$v\" }" > version.json
sed -i.bak "s/^const CACHE = .*/const CACHE = 'nowness-$v';/" sw.js && rm -f sw.js.bak
grep -q "'nowness-$v'" sw.js
echo "$v"
