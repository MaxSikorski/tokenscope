# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Archive, list, or copy public files from a selected Git ref."""
import argparse
import json
from pathlib import Path, PurePosixPath
import subprocess
import zipfile


def git(*args):
    return subprocess.check_output(["git", *args])


def public_files(ref):
    tracked = set(git("ls-tree", "-r", "--name-only", "-z", ref).decode().split("\0")) - {""}
    manifest = json.loads(git("show", f"{ref}:vendor/MANIFEST.json"))
    listed = {entry["path"] for entry in manifest["files"]}
    fixed = {"index.html", "LICENSE", "README.md", "data/catalog.js", "data/generations.js",
             "data/tokenizers.js", "data/calibration.js", "vendor/MANIFEST.json"}
    paths = {path for path in tracked if path in fixed or path.startswith(("css/", "js/", "data/samples/", "vendor/LICENSES/"))
             or (path in listed and (path.startswith("vendor/") or
                 (path.startswith("tokenizers/") and path.count("/") == 1 and path.endswith(".js"))))}
    if not paths or "data/catalog.js" not in paths:
        raise SystemExit("Public file list is empty or lacks data/catalog.js")
    for path in paths:
        if path.startswith("tokenizers/local/") or path.endswith((".local.js", ".local.json")):
            raise SystemExit(f"Refusing local file: {path}")
    return sorted(paths)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ref")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--list", action="store_true")
    modes.add_argument("--copy", metavar="DIRECTORY")
    args = parser.parse_args()
    paths = public_files(args.ref)
    if args.list:
        print("\n".join(paths))
        return
    # Validate the archive entries before publishing or extracting them.
    archive = Path("tokenscope-offline.zip") if not args.copy else Path(args.copy) / ".site-files.zip"
    if args.copy:
        Path(args.copy).mkdir(parents=True, exist_ok=True)
    try:
        subprocess.run(["git", "archive", "--format=zip", "-o", str(archive), args.ref, "--", *paths], check=True)
        allowed = set(paths)
        for path in paths:
            allowed.update(str(parent) + "/" for parent in PurePosixPath(path).parents if str(parent) != ".")
        with zipfile.ZipFile(archive) as zipped:
            entries = zipped.namelist()
            if not entries:
                raise SystemExit("Archive is empty")
            for entry in entries:
                if entry not in allowed or entry.startswith("tokenizers/local/") or entry.endswith((".local.js", ".local.json")):
                    raise SystemExit(f"Unexpected archive entry: {entry}")
            if args.copy:
                zipped.extractall(args.copy)
        print("\n".join(entries))
    finally:
        if args.copy:
            archive.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
