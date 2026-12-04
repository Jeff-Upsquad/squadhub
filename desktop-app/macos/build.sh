#!/usr/bin/env bash
set -euo pipefail

source_dir="$(cd "$(dirname "$0")" && pwd)"
output_dir="${1:-$source_dir/build}"
bundle="$output_dir/SquadHub.app"
build_dir="$(mktemp -d)"
trap 'rm -rf "$build_dir"' EXIT
staged="$build_dir/SquadHub.app"

mkdir -p "$staged/Contents/MacOS" "$staged/Contents/Resources" "$output_dir"
cp "$source_dir/Info.plist" "$staged/Contents/Info.plist"
cp "$source_dir/SquadHub.icns" "$staged/Contents/Resources/SquadHub.icns"
for arch in arm64 x86_64; do
  xcrun swiftc -O -target "${arch}-apple-macosx13.0" "$source_dir/main.swift" -o "$build_dir/SquadHub-$arch"
done
xcrun lipo -create "$build_dir/SquadHub-arm64" "$build_dir/SquadHub-x86_64" -output "$staged/Contents/MacOS/SquadHub"
codesign --force --sign - "$staged"
codesign --verify --strict "$staged"
ditto "$staged" "$bundle"
codesign --verify --strict "$bundle"
printf '%s\n' "$bundle"
