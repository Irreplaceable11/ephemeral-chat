#!/usr/bin/env bash
# Use a trusted build manifest, never a manifest retrieved from the target.
set -euo pipefail
origin=${1:?Usage: bash verify-deployment.sh ORIGIN [SHA256SUMS]}
manifest=${2:-web/SHA256SUMS}
if [[ -z ${2:-} && ! -f $manifest ]]; then manifest=web/dist/SHA256SUMS; fi
checked=0
while read -r expected path; do
  [[ $expected =~ ^[0-9a-f]{64}$ && $path =~ ^[a-zA-Z0-9._/-]+$ && $path != *..* ]] || exit 1
  route=$path
  if [[ $path == index.html ]]; then route=""; fi
  actual=$(curl --fail --silent --show-error --compressed "${origin%/}/$route" | sha256sum)
  if [[ ${actual%% *} != "$expected" ]]; then
    echo "Digest mismatch: $path" >&2
    exit 1
  fi
  echo "OK $path"
  checked=$((checked + 1))
done < "$manifest"
(( checked > 0 ))
