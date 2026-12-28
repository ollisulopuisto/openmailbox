#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: tools/sign-ios.sh --input <unsigned.ipa|app.zip|App.app> --profile <file.mobileprovision> [--identity <name-or-sha1>] [--bundle-id <id>] [--output <signed.ipa>]

Re-signs an unsigned iOS device build using a local Apple signing identity and
provisioning profile, writing a signed .ipa ready to install on an iPhone.
EOF
  exit 1
}

input=""
profile=""
identity=""
bundle_id=""
output=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --input) input="${2:-}"; shift 2 ;;
    --profile) profile="${2:-}"; shift 2 ;;
    --identity) identity="${2:-}"; shift 2 ;;
    --bundle-id) bundle_id="${2:-}"; shift 2 ;;
    --output) output="${2:-}"; shift 2 ;;
    -h|--help) usage ;;
    *) echo "Unknown argument: $1" >&2; usage ;;
  esac
done

[[ -n "$input" && -n "$profile" ]] || usage
[[ -e "$input" ]] || { echo "Input not found: $input" >&2; exit 1; }
[[ -f "$profile" ]] || { echo "Provisioning profile not found: $profile" >&2; exit 1; }

if [[ -z "$identity" ]]; then
  identities=()
  while IFS= read -r line; do
    [[ -n "$line" ]] && identities+=("$line")
  done < <(security find-identity -v -p codesigning | sed -n 's/.*"\(.*\)"/\1/p')
  if [[ ${#identities[@]} -eq 1 ]]; then
    identity="${identities[0]}"
  elif [[ ${#identities[@]} -eq 0 ]]; then
    echo "No valid code signing identities found in keychain." >&2
    exit 1
  else
    echo "Multiple signing identities found; pass --identity:" >&2
    printf '  %s\n' "${identities[@]}" >&2
    exit 1
  fi
fi

workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT

mkdir -p "$workdir/Payload"
case "$input" in
  *.ipa)
    unzip -q "$input" -d "$workdir/unzipped"
    app_src="$(find "$workdir/unzipped/Payload" -maxdepth 1 -name '*.app' | head -n 1)"
    ;;
  *.zip)
    unzip -q "$input" -d "$workdir/unzipped"
    app_src="$(find "$workdir/unzipped" -maxdepth 2 -name '*.app' | head -n 1)"
    ;;
  *.app)
    app_src="$input"
    ;;
  *)
    echo "Unsupported input format (expected .ipa, .zip, or .app): $input" >&2
    exit 1
    ;;
esac

[[ -n "${app_src:-}" && -d "$app_src" ]] || { echo "No .app bundle found inside $input" >&2; exit 1; }
app="$workdir/Payload/$(basename "$app_src")"
ditto "$app_src" "$app"

profile_plist="$workdir/profile.plist"
entitlements="$workdir/entitlements.plist"
security cms -D -i "$profile" > "$profile_plist"
/usr/libexec/PlistBuddy -x -c 'Print :Entitlements' "$profile_plist" > "$entitlements"

cp "$profile" "$app/embedded.mobileprovision"

if [[ -n "$bundle_id" ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $bundle_id" "$app/Info.plist"
fi

if [[ -d "$app/Frameworks" ]]; then
  while IFS= read -r -d '' item; do
    codesign --force --sign "$identity" --timestamp=none "$item"
  done < <(find "$app/Frameworks" -maxdepth 1 \( -name '*.framework' -o -name '*.dylib' \) -print0)
fi

if [[ -d "$app/PlugIns" ]]; then
  while IFS= read -r -d '' ext; do
    if [[ -n "$bundle_id" && -f "$ext/Info.plist" ]]; then
      ext_suffix="$(basename "$ext" .appex)"
      /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier ${bundle_id}.${ext_suffix}" "$ext/Info.plist"
    fi
    cp "$profile" "$ext/embedded.mobileprovision"
    codesign --force --sign "$identity" --timestamp=none --entitlements "$entitlements" "$ext"
  done < <(find "$app/PlugIns" -maxdepth 1 -name '*.appex' -print0)
fi

codesign --force --sign "$identity" --timestamp=none --entitlements "$entitlements" "$app"
codesign --verify --strict --deep "$app"

if [[ -z "$output" ]]; then
  output="$(dirname "$input")/$(basename "${input%.*}")-signed.ipa"
fi

mkdir -p "$(dirname "$output")"
output_abs="$(cd "$(dirname "$output")" && pwd)/$(basename "$output")"
(cd "$workdir" && zip -qry "$output_abs" Payload)

echo "Signed IPA written to: $output_abs"
echo "Install with:"
echo "  xcrun devicectl device install app --device <DEVICE_ID> \"$output_abs\""
