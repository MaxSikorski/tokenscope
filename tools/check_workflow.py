# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Check security-sensitive weekly workflow conventions without network access."""
import argparse
from pathlib import Path
import re
import sys

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github/workflows"


def check(text, pages=False):
    errors = []
    uses = re.findall(r'''(?m)^\s*-?\s*(?:uses|"uses"|'uses')\s*:\s*(.*?)\s*$''', text)
    if not uses or any(not re.fullmatch(r'''(?:[^\s@'"#]+@[0-9a-fA-F]{40}|"[^"@]+@[0-9a-fA-F]{40}"|'[^'@]+@[0-9a-fA-F]{40}')\s+#\s+v\S+''', item) for item in uses):
        errors.append("Every uses must have a 40-hex SHA and version comment")
    if not re.search(r"(?m)^permissions:\s*\{\}\s*$", text):
        errors.append("Missing top-level permissions: {}")
    if re.search(r"\bpull_request_target\b", text):
        errors.append("pull_request_target is forbidden")
    if not pages:
        crons = re.findall(r'''(?m)^\s*-?\s*(?:cron|"cron"|'cron')\s*:\s*(.*?)\s*$''', text)
        if len(crons) != 1 or not re.fullmatch(r'''["']17 9 \* \* 1["']\s*(?:#.*)?''', crons[0]):
            errors.append("Expected exactly one weekly cron")
        schedules = list(re.finditer(r"(?m)^(\s*)schedule:\s*(?:#.*)?$", text))
        if len(schedules) != 1:
            errors.append("Expected exactly one schedule mapping")
        else:
            schedule = schedules[0]
            indent = len(schedule.group(1))
            entries = []
            for line in text[schedule.end():].splitlines():
                if not line.strip() or line.lstrip().startswith("#"):
                    continue
                if len(line) - len(line.lstrip()) <= indent:
                    break
                if re.match(r"^\s*-\s+", line):
                    entries.append(line)
            if len(entries) != 1 or not re.fullmatch(r'''\s*-\s*cron:\s*["']17 9 \* \* 1["']\s*(?:#.*)?''', entries[0]):
                errors.append("Expected exactly one schedule entry")
    else:
        required = (
            r"(?m)^  push:\s*\n    branches:\s*\[release\]\s*$",
            r"(?m)^  workflow_dispatch:\s*$",
            r"(?m)^  workflow_run:\s*\n    workflows:\s*\[Weekly catalog refresh\]\s*\n    types:\s*\[completed\]\s*$",
        )
        if not re.search(r"(?m)^on:\s*$", text) or any(not re.search(pattern, text) for pattern in required):
            errors.append("Expected release push, workflow_dispatch, and completed weekly workflow_run triggers")
    # A run block ends at the next nonblank line with no greater indentation.
    lines = text.splitlines()
    for index, line in enumerate(lines):
        match = re.match(r'''^(\s*(?:-\s*)?)(?:run|"run"|'run')\s*:\s*(.*)$''', line)
        if not match:
            continue
        indent = len(match.group(1))
        body = [match.group(2)]
        for following in lines[index + 1:]:
            if following.strip() and len(following) - len(following.lstrip()) <= indent:
                break
            body.append(following)
        if "${{" in "\n".join(body):
            errors.append("Expressions are forbidden in run steps")
    return errors


def self_test():
    valid = '''permissions: {}
on:
  schedule:
    - cron: "17 9 * * 1"
jobs:
  test:
    steps:
      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v1.2.3
      - run: |
          echo safe
'''
    assert not check(valid)
    assert not check(valid + "        env:\n          GH_TOKEN: ${{ github.token }}\n")
    for broken in (valid.replace("0123456789abcdef0123456789abcdef01234567", "v1"),
                   valid.replace(" # v1.2.3", ""), valid.replace("permissions: {}", "permissions: write-all"),
                   valid + "pull_request_target:\n", valid.replace("17 9", "18 9"),
                   valid.replace("echo safe", "echo ${{ github.event.issue.title }}"),
                   valid.replace("echo safe", "echo ${{ github.event['issue'].title }}"),
                   valid.replace("echo safe", "echo ${{ inputs.value }}"),
                   valid + '      - "uses": owner/action@main\n',
                   valid + "      - 'uses': 'owner/action@main'\n",
                   valid.replace('    - cron: "17 9 * * 1"', '    - cron: "17 9 * * 1"\n    - unexpected: value'),
                   valid.replace('    - cron: "17 9 * * 1"', '    - cron: "17 9 * * 1"\n    - cron: "18 9 * * 1"')):
        assert check(broken), broken
    pages = """on:
  push:
    branches: [release]
  workflow_dispatch:
  workflow_run:
    workflows: [Weekly catalog refresh]
    types: [completed]
""" + valid.replace('on:\n  schedule:\n    - cron: "17 9 * * 1"\n', '')
    assert not check(pages, pages=True)
    for broken in (pages.replace('branches: [release]', 'branches: [main]'),
                   pages.replace('workflow_dispatch:', 'other:'),
                   pages.replace('types: [completed]', 'types: [requested]'),
                   pages.replace('Weekly catalog refresh', 'Other')):
        assert check(broken, pages=True), broken
    print("Self-test passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    failed = False
    for name in ("weekly.yml", "pages.yml"):
        try:
            errors = check((WORKFLOWS / name).read_text(encoding="utf-8"), pages=name == "pages.yml")
        except OSError as exc:
            errors = [f"Cannot read workflow: {exc}"]
        if errors:
            failed = True
            for error in errors:
                print(f"{name}: {error}", file=sys.stderr)
    if failed:
        sys.exit(1)
    print("Workflow checks passed")


if __name__ == "__main__":
    main()
