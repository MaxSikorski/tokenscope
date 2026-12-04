# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Archive, list, or copy public files from a selected Git ref."""
import argparse
import json
import io
import os
import sys
import tempfile
from contextlib import redirect_stdout
from unittest.mock import patch
from pathlib import Path, PurePosixPath
import subprocess
import zipfile


def git(*args):
    return subprocess.check_output(["git", *args])


def public_files(ref):
    tracked = set(git("ls-tree", "-r", "--name-only", "-z", ref).decode().split("\0")) - {""}
    manifest = json.loads(git("show", f"{ref}:vendor/MANIFEST.json"))
    listed = {entry["path"] for entry in manifest["files"]}
    for path in tracked & listed:
        if path.startswith("tokenizers/local/") or path.endswith((".local.js", ".local.json")):
            raise SystemExit(f"Refusing local file: {path}")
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


def self_test():
    tracked = ["index.html", "data/catalog.js", "css/site.css", "vendor/MANIFEST.json",
               "vendor/lib.js", "tokenizers/public.js", "private.txt"]
    manifest = {"files": [{"path": "vendor/lib.js"}, {"path": "tokenizers/public.js"}]}

    def files(paths, listing):
        def fake_git(*args):
            if args[0] == "ls-tree":
                return ("\0".join(paths) + "\0").encode()
            return json.dumps({"files": [{"path": path} for path in listing]}).encode()
        with patch(__name__ + ".git", side_effect=fake_git):
            return public_files("fixture")

    assert files(tracked, [entry["path"] for entry in manifest["files"]]) == sorted(tracked[:-1])
    for local in ("css/secret.local.js", "data/samples/secret.local.json", "tokenizers/local/secret.js"):
        try:
            files(tracked + [local], [local])
        except SystemExit as exc:
            assert "Refusing local file" in str(exc), exc
        else:
            raise AssertionError(f"Accepted local file: {local}")
    try:
        files([], [])
    except SystemExit as exc:
        assert "empty" in str(exc), exc
    else:
        raise AssertionError("Accepted empty public file list")

    # A rejected archive must not survive in zip mode.
    def bad_archive(command, check):
        with zipfile.ZipFile(command[command.index("-o") + 1], "w") as zipped:
            zipped.writestr("unexpected.local.js", "private")
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent.parent) as directory:
        old_cwd = Path.cwd()
        try:
            os.chdir(directory)
            with patch.object(sys, "argv", ["build_offline.py", "fixture"]), \
                 patch(__name__ + ".public_files", return_value=["data/catalog.js"]), \
                 patch(__name__ + ".subprocess.run", side_effect=bad_archive), \
                 redirect_stdout(io.StringIO()):
                try:
                    main()
                except SystemExit as exc:
                    assert "Unexpected archive entry" in str(exc), exc
                else:
                    raise AssertionError("Accepted unexpected archive entry")
            assert not Path("tokenscope-offline.zip").exists()
        finally:
            os.chdir(old_cwd)
    print("Self-test passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ref", nargs="?")
    parser.add_argument("--self-test", action="store_true")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--list", action="store_true")
    modes.add_argument("--copy", metavar="DIRECTORY")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    if not args.ref:
        parser.error("the following arguments are required: ref")
    try:
        build(args)
    except BaseException:
        if not args.copy and not args.list:
            Path("tokenscope-offline.zip").unlink(missing_ok=True)
        raise


def build(args):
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
