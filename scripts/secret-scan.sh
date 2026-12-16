#!/usr/bin/env bash
# Secret & privacy scan. Fails (exit 1) if a file that must never be pushed is present.
# Usage: scripts/secret-scan.sh            -> scans staged files (pre-commit / pre-push)
#        scripts/secret-scan.sh --all      -> scans every tracked file (CI)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

if [[ "${1:-}" == "--all" ]]; then
  files=$(git ls-files)
else
  files=$(git diff --cached --name-only --diff-filter=ACM)
fi

fail=0
while IFS= read -r f; do
  [[ -z "$f" || ! -f "$f" ]] && continue
  # 1) Forbidden file names: env files, private data, twin/corrections JSON, floor plan images.
  case "$f" in
    .env|.env.*|*/.env|*/.env.*|data/raw/*|data/private/*|*.twin.json|*.sensetwin.json|*.corrections.json|*_overlay.png|*/floorplans/*)
      echo "BLOCKED file path: $f"; fail=1; continue ;;
  esac
  # Floor plan images are only allowed for the synthetic test plan.
  if [[ "$f" =~ \.(png|jpe?g|heic|webp|tiff?)$ ]] && [[ "$f" =~ (floor|plan|evac) ]] && [[ "$f" != *test_plan* ]]; then
    echo "BLOCKED possible floor plan image: $f"; fail=1; continue
  fi
  # 2) Files over 50 MB.
  if [[ $(wc -c < "$f") -gt 52428800 ]]; then echo "BLOCKED >50MB: $f"; fail=1; continue; fi
  # 3) Key-like content (Anthropic keys, GitHub/AWS tokens, private keys).
  [[ "$f" == scripts/secret-scan.sh ]] && continue
  # The official OpenCV.js build embeds ~16 MB of base64 WebAssembly that happens to contain "AKIA" + 16 capitals
  # (looks like an AWS key id, but is program bytes). Skip ONLY that exact file, and only while its checksum
  # matches the official download (web/vendor/opencv/README.md); any edit to it gets scanned again.
  if [[ "$f" == web/vendor/opencv/opencv.js ]] && \
     [[ $(sha256sum "$f" | cut -d' ' -f1) == efa9e76529df8bf21fd8256be99ee11add2c4ca60a76d76585d58c9cb8ea1f64 ]]; then
    continue
  fi
  if grep -IEn 'sk-ant-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----' "$f" >/dev/null 2>&1; then
    echo "BLOCKED key-like content in: $f"; fail=1
  fi
done <<< "$files"

if [[ $fail -ne 0 ]]; then echo "Secret scan FAILED. Nothing was pushed."; exit 1; fi
echo "Secret scan passed."
