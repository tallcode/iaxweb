#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat <<'HELP'
用法: backup-oss.sh <data-dir>
  将 ai.sqlite 的在线快照压缩后上传到 oss://br5ai/backup/sqlite/
  将 rec/ 全目录同步到 oss://br5ai/backup/rec/，跳过同名对象。
  录音默认并发 32，可通过环境变量 OSS_REC_JOBS 调整。
  使用当前用户的 ossutil 2.x 配置，不删除本地录音或 OSS 对象。
HELP
}

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  usage
  exit 0
fi
if (( $# != 1 )) || [[ ! -d "$1" ]]; then
  usage >&2
  exit 64
fi

data_dir=$(CDPATH='' cd -- "$1" && pwd -P)
jobs=${OSS_REC_JOBS:-32}
destination=oss://br5ai/backup
if [[ ! $jobs =~ ^[1-9][0-9]*$ ]]; then
  echo '错误: OSS_REC_JOBS 必须是正整数' >&2
  exit 64
fi

for tool in sqlite3 zstd ossutil; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "错误: 未找到 $tool" >&2
    exit 69
  fi
done
if [[ $(ossutil version) != 2.* ]]; then
  echo '错误: 请使用 ossutil 2.x' >&2
  exit 69
fi
if [[ ! -f "$data_dir/ai.sqlite" || ! -r "$data_dir/ai.sqlite" || ! -d "$data_dir/rec" || ! -r "$data_dir/rec" ]]; then
  echo "错误: $data_dir 下需要可读的 ai.sqlite 和 rec/ 目录" >&2
  exit 66
fi

# Limit cleanup to this run's private directory, even when compression or upload fails.
backup_sqlite() (
  work=$(mktemp -d "${TMPDIR:-/tmp}/iaxweb-sqlite.XXXXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP

  timestamp=$(date -u '+%Y%m%dT%H%M%SZ')
  snapshot="$work/snapshot.sqlite"
  archive="$work/ai-$timestamp.sqlite.zst"
  (
    cd -- "$work"
    sqlite3 "$data_dir/ai.sqlite" '.timeout 5000' '.backup snapshot.sqlite'
  )
  if [[ $(sqlite3 "$snapshot" 'PRAGMA query_only = ON; PRAGMA integrity_check;') != ok ]]; then
    echo '错误: SQLite 快照完整性检查失败。' >&2
    exit 65
  fi
  zstd -q -3 -o "$archive" "$snapshot"
  zstd -q -t "$archive"
  target="$destination/sqlite/${archive##*/}"
  printf '上传数据库快照到 %s\n' "$target"
  ossutil cp "$archive" "$target" --acl private --checkpoint-dir "$work/checkpoints"
)

# ossutil reports byte percentages. Use its object counters, excluding directory markers.
recording_progress() {
  local line total uploaded skipped percent filled
  local bar='####################' spaces='                    '
  local total_pattern='Total ([0-9]+) files?'
  local done_pattern='done:\(([0-9]+) objects?'
  local skip_pattern='skipped:\(([0-9]+) objects?'
  while IFS= read -r -d $'\r' line || [[ -n $line ]]; do
    if [[ $line =~ $total_pattern ]]; then
      total=${BASH_REMATCH[1]}
      uploaded=0
      skipped=0
      if [[ $line =~ $done_pattern ]]; then uploaded=${BASH_REMATCH[1]}; fi
      if [[ $line =~ $skip_pattern ]]; then skipped=${BASH_REMATCH[1]}; fi
      if (( total > 0 )); then
        percent=$(( (uploaded + skipped) * 100 / total ))
        filled=$(( percent / 5 ))
        printf '\r[%s%s] %3d%%  已上传 %d  跳过 %d  总计 %d' \
          "${bar:0:filled}" "${spaces:filled}" "$percent" "$uploaded" "$skipped" "$total"
      fi
    fi
    # Keep diagnostics and the final summary, including object failures.
    if [[ $line =~ [^[:space:]] && $line != Total* ]]; then
      printf '\n%s\n' "$line"
    fi
  done
}

printf '[1/2] 备份并压缩 SQLite 数据库\n'
backup_sqlite
printf '[2/2] 同步录音到 %s/rec/，并发 %s，扫描本地与 OSS 目录…\n' "$destination" "$jobs"
ossutil sync "$data_dir/rec/" "$destination/rec/" \
  --ignore-existing --job "$jobs" --acl private --max-sync-num 5000000 \
  --output-dir "$data_dir/ossutil_output" --language en --no-progress=false \
  | recording_progress
printf '备份完成。\n'
