#!/usr/bin/env python3
"""Stage a signed SquadHub.app and its updater manifest for publication."""
import argparse
import json
import plistlib
import re
import shutil
import subprocess
import tarfile
from pathlib import Path

FEED = "https://squadhub.in/downloads/unified-mac"
BUNDLE_ID = "in.squadhub.unified"
TARGETS = {"arm64": "darwin-aarch64", "x86_64": "darwin-x86_64"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Tauri-built SquadHub.app beside its signed updater archive")
    parser.add_argument("output", type=Path, help="Local staging directory")
    parser.add_argument("--notes", default="", help="Release notes displayed in Settings")
    args = parser.parse_args()
    archive = args.app.with_name(args.app.name + ".tar.gz")
    signature = archive.with_name(archive.name + ".sig").read_text().strip()
    if not signature:
        parser.error("The updater archive has an empty signature.")

    with (args.app / "Contents/Info.plist").open("rb") as plist:
        bundle = plistlib.load(plist)
    with tarfile.open(archive, "r:gz") as tar:
        archived_plist = tar.extractfile(f"{args.app.name}/Contents/Info.plist")
        if archived_plist is None or plistlib.load(archived_plist) != bundle:
            parser.error("The updater archive does not match the app bundle.")

    if bundle.get("CFBundleIdentifier") != BUNDLE_ID:
        parser.error("Expected the unified SquadHub app.")
    version = bundle["CFBundleShortVersionString"]
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?", version):
        parser.error("Expected a version in SemVer format.")

    executable = args.app / "Contents/MacOS" / bundle["CFBundleExecutable"]
    architectures = subprocess.check_output(["xcrun", "lipo", "-archs", executable], text=True).split()
    if not architectures or any(arch not in TARGETS for arch in architectures):
        parser.error("Expected an Apple Silicon, Intel, or universal Mac build.")

    tag = "universal" if len(architectures) == 2 else architectures[0]
    filename = f"SquadHub-{version}-{tag}.app.tar.gz"
    args.output.mkdir(parents=True, exist_ok=True)
    manifest_path = args.output / "latest.json"
    platforms = {}
    if manifest_path.exists():
        previous = json.loads(manifest_path.read_text())
        if previous["version"] == version:
            platforms.update(previous["platforms"])

    shutil.copyfile(archive, args.output / filename)
    shutil.copyfile(archive.with_name(archive.name + ".sig"), args.output / (filename + ".sig"))
    for arch in architectures:
        platforms[TARGETS[arch]] = {"url": f"{FEED}/{filename}", "signature": signature}

    manifest = {"version": version, "notes": args.notes, "platforms": platforms}
    temporary = args.output / ".latest.json.tmp"
    temporary.write_text(json.dumps(manifest, indent=2) + "\n")
    temporary.replace(manifest_path)
    print(manifest_path)


if __name__ == "__main__":
    main()
