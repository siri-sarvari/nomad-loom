#!/usr/bin/env bash
set -euo pipefail

profile=${1:?Usage: bash scripts/coverage-summary.sh PROFILE}
package_profile=$(mktemp)
trap 'rm -f "$package_profile"' EXIT

coverage_row() {
  go tool cover -func="$2" | awk -v label="$1" '$1 == "total:" { print "| " label " | " $NF " |" }'
}

echo '| Go package | Statement coverage |'
echo '| --- | ---: |'
go list ./... | while read -r pkg; do
  # Keep all test runs for this exact package. Go merges repeated blocks.
  awk -v pkg="$pkg" '
    NR == 1 { print; next }
    { dir = $0; sub("/[^/]+$", "", dir) }
    dir == pkg
  ' "$profile" > "$package_profile"
  coverage_row "\`$pkg\`" "$package_profile"
done
coverage_row '**Total**' "$profile"
