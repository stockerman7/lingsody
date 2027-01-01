#!/usr/bin/env bash
# Lingsody Unified 5-Gate Verification Script
# Gates:
#   1. JS/ESM syntax check (node --check)
#   2. Trusted Types CSP check (zero innerHTML/outerHTML/insertAdjacentHTML in src/)
#   3. Platform adapter isolation (shared layers cannot directly import platforms/disney|netflix|youtube)
#   4. _locales/{en,ko} 1:1 key, placeholder & Chromium MessageBundle check
#   5. Unit test suite (npm test / node --test)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FAIL=0

echo "=== Lingsody Unified Verification ==="

# Gate 1: JS / ESM syntax check
echo "[1/5] Checking JS/ESM syntax..."
JS_FILES=()
while IFS= read -r -d '' file; do
  JS_FILES+=("$file")
done < <(find src tests scripts -type f \( -name "*.js" -o -name "*.mjs" \) -print0 2>/dev/null || true)

if [ ${#JS_FILES[@]} -eq 0 ]; then
  echo "  SKIP: No JS/MJS files under src/, tests/, or scripts/ yet."
else
  for f in "${JS_FILES[@]}"; do
    if ! node --check "$f"; then
      echo "  FAIL: Syntax error in $f"
      FAIL=1
    fi
  done
  echo "  PASS: Checked ${#JS_FILES[@]} JS/MJS file(s)."
fi

# Gate 2: Trusted Types CSP (zero innerHTML / outerHTML / insertAdjacentHTML)
echo "[2/5] Checking Trusted Types CSP (zero innerHTML in src/)..."
if [ ! -d "src" ]; then
  echo "  SKIP: src/ directory not scaffolded yet."
else
  if grep -rnE "\b(innerHTML|outerHTML|insertAdjacentHTML)\b" src/; then
    echo "  FAIL: Forbidden HTML sink found in src/."
    FAIL=1
  else
    echo "  PASS: 0 forbidden HTML sinks in src/."
  fi
fi

# Gate 3: Strict Platform Adapter Isolation
echo "[3/5] Checking platform adapter boundary isolation..."
SHARED_DIRS=()
for d in src/content src/core src/ui src/sidepanel src/storage src/background; do
  [ -d "$d" ] && SHARED_DIRS+=("$d")
done

if [ ${#SHARED_DIRS[@]} -eq 0 ]; then
  echo "  SKIP: Shared src/ directories not scaffolded yet."
else
  if grep -rnE "(from[[:space:]]+['\"][^'\"]*platforms/(disney|netflix|youtube)|import[[:space:]]*\([[:space:]]*['\"][^'\"]*platforms/(disney|netflix|youtube))" "${SHARED_DIRS[@]}"; then
    echo "  FAIL: Shared layer directly imports platform-specific module. Route through src/platforms/registry.js."
    FAIL=1
  else
    echo "  PASS: Zero cross-platform direct imports in shared layers."
  fi
fi

# Gate 4: _locales/{en,ko} 1:1 parity & Chromium MessageBundle guard
echo "[4/5] Checking _locales/{en,ko} parity & MessageBundle safety..."
if [ ! -f "_locales/en/messages.json" ] && [ ! -f "_locales/ko/messages.json" ]; then
  echo "  SKIP: _locales/{en,ko}/messages.json not created yet."
else
  python3 - <<'PY' || FAIL=1
import json, os, re, sys

en_path = "_locales/en/messages.json"
ko_path = "_locales/ko/messages.json"
if not (os.path.isfile(en_path) and os.path.isfile(ko_path)):
    print("  FAIL: Both _locales/en/messages.json and _locales/ko/messages.json must exist.")
    sys.exit(1)

with open(en_path, encoding="utf-8") as f:
    en = json.load(f)
with open(ko_path, encoding="utf-8") as f:
    ko = json.load(f)

en_keys, ko_keys = set(en.keys()), set(ko.keys())
missing_in_ko = sorted(en_keys - ko_keys)
missing_in_en = sorted(ko_keys - en_keys)
errors = []

if missing_in_ko:
    errors.append(f"Keys missing in ko ({len(missing_in_ko)}): {missing_in_ko[:10]}")
if missing_in_en:
    errors.append(f"Keys missing in en ({len(missing_in_en)}): {missing_in_en[:10]}")

for locale_name, data in (("en", en), ("ko", ko)):
    for key, entry in data.items():
        msg = entry.get("message", "") if isinstance(entry, dict) else ""
        if re.search(r"\$\d+\$\d+", msg):
            errors.append(f"Adjacent raw placeholders in {locale_name}.{key}: {msg!r}")

for key in sorted(en_keys & ko_keys):
    en_ph = sorted((en[key].get("placeholders") or {}).keys())
    ko_ph = sorted((ko[key].get("placeholders") or {}).keys())
    if en_ph != ko_ph:
        errors.append(f"Placeholder mismatch for '{key}': en={en_ph} vs ko={ko_ph}")

if errors:
    for e in errors:
        print("  FAIL:", e)
    sys.exit(1)

print(f"  PASS: {len(en_keys)} en/ko keys in 1:1 parity, 0 MessageBundle issues.")
PY
fi

# Gate 5: Unit tests
echo "[5/5] Running unit tests..."
if [ ! -f "package.json" ] || [ ! -d "tests" ]; then
  echo "  SKIP: package.json or tests/ not scaffolded yet."
else
  if ! npm test; then
    echo "  FAIL: npm test failed."
    FAIL=1
  else
    echo "  PASS: Unit tests passed."
  fi
fi

if [ "$FAIL" -ne 0 ]; then
  echo "=== VERIFICATION FAILED ==="
  exit 1
fi

echo "=== ALL ACTIVE GATES PASSED ==="
