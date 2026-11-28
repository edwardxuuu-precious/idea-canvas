#!/bin/bash
# Assemble 想法画布.html from src/. Edit src/, then run this script.
# --check exits non-zero when 想法画布.html differs from what src/ would produce.
set -euo pipefail

check_only=0
if [[ $# -eq 1 && "$1" == "--check" ]]; then
    check_only=1
elif [[ $# -ne 0 ]]; then
    printf '用法: %s [--check]\n' "$0" >&2
    exit 2
fi

project_dir="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
src_dir="$project_dir/src"
output="$project_dir/想法画布.html"
include='^<!-- @include ([A-Za-z0-9._/-]+) -->$'
traversal='(^|/)\.\.(/|$)'

bundle() {
    local line rel
    while IFS= read -r line || [[ -n "$line" ]]; do
        if [[ "$line" =~ $include ]]; then
            rel="${BASH_REMATCH[1]}"
            if [[ "$rel" == /* || "$rel" =~ $traversal ]]; then
                printf '非法的 @include 路径: %s\n' "$rel" >&2
                return 1
            fi
            cat "$src_dir/$rel"
            printf '\n'
        else
            printf '%s\n' "$line"
        fi
    done < "$src_dir/index.html"
}

if [[ "$check_only" -eq 0 && -d "$output" ]]; then
    printf '输出路径被文件夹占用: %s\n' "$output" >&2
    exit 1
fi

if [[ "$check_only" -eq 1 ]]; then
    staged="$(mktemp "${TMPDIR:-/tmp}/idea-canvas-bundle.XXXXXXXX")"
else
    staged="$(mktemp "$project_dir/.bundle.XXXXXXXX")"
fi
trap 'rm -f -- "$staged"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
bundle > "$staged"

if [[ "$check_only" -eq 1 ]]; then
    if ! cmp -s "$staged" "$output"; then
        printf '想法画布.html 与 src/ 不一致。请修改 src/ 后运行 tools/bundle.sh。\n' >&2
        exit 1
    fi
    exit 0
fi

chmod 0644 "$staged"
mv -f -- "$staged" "$output"
trap - EXIT
printf '%s\n' "$output"
