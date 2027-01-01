#!/usr/bin/env bash
#
# 发布脚本：在服务器上，从 git 工作区发布到线上目录。
#
# 先在独立目录完成安装、构建和自检，这段时间线上照常运行。全部通过后才停服务、
# 换上新版本、启动并核对。切换后任何一步失败都自动换回旧版本。
#
# 用法（在要发布的 git 工作区执行，可以就是线上目录本身）：
#   bash app/deploy/deploy.sh                    # 发布当前提交
#   SCHEMA_CHANGED=1 bash app/deploy/deploy.sh   # 本次改了数据库结构，会先备份再升级
#   DRY_RUN=1 bash app/deploy/deploy.sh          # 只构建和自检，不切换
#   bash app/deploy/deploy.sh rollback           # 换回上一次发布前的版本
#   bash app/deploy/deploy.sh status             # 核对线上与发布清单是否一致
#
# 可用环境变量见 deploy/README.md。

set -euo pipefail

ACTION="${1:-deploy}"
LIVE_ROOT="$(realpath -m "${LIVE_ROOT:-/software/ai-comic-drama}")"
RELEASES_DIR="${RELEASES_DIR:-/software/.comic-releases}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3100/api/health}"
HEALTH_TIMEOUT_SEC="${HEALTH_TIMEOUT_SEC:-90}"
DRAIN_TIMEOUT_SEC="${DRAIN_TIMEOUT_SEC:-600}"
STOP_TIMEOUT_SEC="${STOP_TIMEOUT_SEC:-720}"
SETTLE_SEC="${SETTLE_SEC:-10}"
BUILD_HEAP_MB="${BUILD_HEAP_MB:-4096}"
MIN_FREE_MB="${MIN_FREE_MB:-6144}"
KEEP_RELEASES="${KEEP_RELEASES:-2}"
SCHEMA_CHANGED="${SCHEMA_CHANGED:-0}"
DRY_RUN="${DRY_RUN:-0}"

WEB=ai-comic-drama.service
WORKERS=(ai-comic-screenplay-worker.service ai-comic-asset-worker.service)
SOURCE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
LIVE_APP="${LIVE_ROOT}/app"
SCHEMA_FILE="${LIVE_APP}/.schema-hash"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

# 切换和回退的运行内容。源码、.env.local、用户上传、私有素材和曲库始终留在原处。
SWAP=(.next build node_modules .git-commit)

log() { printf '\n==> %s\n' "$*"; }
fail() {
  printf '\n!! %s\n' "$*" >&2
  exit 1
}

unit_value() { systemctl show "$1" -p "$2" --value 2>/dev/null || true; }

# 已安装的后台没在运行，多半是上次出错后停下的。先查清再发布，避免误报成功。
collect_services() {
  RUNNING=()
  local unit
  for unit in "${WORKERS[@]}" "$WEB"; do
    if [ "$(unit_value "$unit" LoadState)" != "loaded" ]; then
      [ "$unit" != "$WEB" ] || fail "没有安装 ${WEB}"
      log "没有安装 ${unit}，跳过"
    elif [ "$(unit_value "$unit" ActiveState)" = "active" ]; then
      RUNNING+=("$unit")
    else
      fail "${unit} 当前是 $(unit_value "$unit" ActiveState)，请先排查再发布"
    fi
  done
}

# 先停后台再停网页。后台收到停止信号会做完手上的任务，所以等待时间较长。
# Next 停止后 systemd 会显示 failed 而不是 inactive，这里以进程退出为准。
stop_services() {
  local unit deadline
  for unit in "${RUNNING[@]}"; do
    log "停止 ${unit}"
    systemctl stop "$unit" || true
    deadline=$((SECONDS + STOP_TIMEOUT_SEC))
    while [ "$(unit_value "$unit" MainPID)" != "0" ]; do
      [ "$SECONDS" -lt "$deadline" ] || return 1
      sleep 1
    done
    systemctl reset-failed "$unit" 2>/dev/null || true
  done
}

# 先起网页，再起后台。
start_services() {
  local index
  for ((index = ${#RUNNING[@]} - 1; index >= 0; index--)); do
    log "启动 ${RUNNING[$index]}"
    systemctl start "${RUNNING[$index]}" || return 1
  done
}

health_commit() {
  curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null |
    sed -n 's/.*"commit"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' || true
}

verify_services() {
  local expected="$1" deadline=$((SECONDS + HEALTH_TIMEOUT_SEC)) unit
  until [ "$(health_commit)" = "$expected" ]; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "健康检查没有返回提交 ${expected}" >&2
      return 1
    fi
    sleep 2
  done
  # 启动后马上崩溃的后台会反复重启，等一会儿再看。
  sleep "$SETTLE_SEC"
  for unit in "${RUNNING[@]}"; do
    if [ "$(unit_value "$unit" ActiveState)" != "active" ] ||
      [ "$(unit_value "$unit" NRestarts)" != "0" ]; then
      echo "${unit} 没有稳定运行" >&2
      return 1
    fi
  done
}

# swap_items 新内容目录 旧内容存放目录：逐项把线上内容移走，再放上新内容。
swap_items() {
  local item
  mkdir -p "$2" || return 1
  for item in "${SWAP[@]}"; do
    [ -e "$1/$item" ] || continue
    if [ -e "${LIVE_APP}/${item}" ]; then
      mv "${LIVE_APP}/${item}" "$2/${item}" || return 1
    fi
    mv "$1/${item}" "${LIVE_APP}/${item}" || return 1
  done
}

# 已打开的旧页面还会请求旧的静态文件，保留两周内的，避免点击后报错。
keep_static() {
  [ -d "$1/.next/static" ] || return 0
  (cd "$1/.next/static" && find . -type f -mtime -14 \
    -exec cp -pn --parents -t "${LIVE_APP}/.next/static" {} +) || true
}

write_manifest() {
  node "${SOURCE_ROOT}/app/scripts/release-manifest.mjs" collect \
    --app "$LIVE_APP" --health "$HEALTH_URL" --rollback "$1" \
    --out "${LIVE_APP}/.release.json" \
    --out "${SOURCE_ROOT}/status/current-release.json"
}

[ -d "$LIVE_APP" ] || fail "找不到线上目录 ${LIVE_APP}"

if [ "$ACTION" = "status" ]; then
  exec node "${SOURCE_ROOT}/app/scripts/release-manifest.mjs" verify \
    --app "$LIVE_APP" --health "$HEALTH_URL" --manifest "${LIVE_APP}/.release.json"
fi

mkdir -p "$RELEASES_DIR"
exec 9>"${RELEASES_DIR}/.lock"
flock -n 9 || fail "另一个发布正在进行"
[ "$(stat -c %d "$RELEASES_DIR")" = "$(stat -c %d "$LIVE_APP")" ] ||
  fail "RELEASES_DIR 必须和线上目录在同一块磁盘，否则切换时会长时间停机"

# --- 回退 ---
if [ "$ACTION" = "rollback" ]; then
  previous="${2:-$(find "$RELEASES_DIR" -maxdepth 1 -type d -name 'previous-*' | sort | tail -1)}"
  [ -n "$previous" ] && [ -s "$previous/.git-commit" ] && [ -d "$previous/.next" ] ||
    fail "没有可用的回退目录"
  expected="$(cat "$previous/.git-commit")"
  collect_services
  log "换回 ${expected}"
  if ! stop_services; then
    start_services || true
    fail "服务没有在 ${STOP_TIMEOUT_SEC}s 内停下，已重新启动，线上内容未改动"
  fi
  replaced="${RELEASES_DIR}/replaced-${STAMP}"
  swap_items "$previous" "$replaced" || fail "换回时出错，请检查 ${previous} 和 ${replaced}"
  rmdir "$previous" 2>/dev/null || true
  start_services || true
  verify_services "$expected" ||
    fail "回退后仍不健康，请查看 journalctl -u ${WEB} -n 100 --no-pager"
  write_manifest "$replaced"
  log "回退完成。代码回退不会还原数据库结构，见 docs/modules/02-data-model.md"
  exit 0
fi
[ "$ACTION" = "deploy" ] || fail "不认识的操作：${ACTION}"

# --- 发布前检查 ---
git -C "$SOURCE_ROOT" diff --quiet HEAD -- . ':(exclude)status' ||
  fail "工作区有未提交的改动，请先提交"
commit="$(git -C "$SOURCE_ROOT" rev-parse HEAD)"
[ -f "${LIVE_APP}/.env.local" ] || fail "线上目录缺少 .env.local"
free_mb="$(df -Pm "$RELEASES_DIR" | awk 'NR==2 {print $4}')"
[ "$free_mb" -ge "$MIN_FREE_MB" ] || fail "磁盘剩余 ${free_mb}MB，少于 ${MIN_FREE_MB}MB"
collect_services

stage="${RELEASES_DIR}/stage-${STAMP}"
previous="${RELEASES_DIR}/previous-${STAMP}"
trap 'rm -rf -- "$stage" "${stage}-live"' EXIT

log "在 ${stage} 构建 ${commit}，线上继续运行"
mkdir -p "$stage"
git -C "$SOURCE_ROOT" archive "$commit" | tar -x -C "$stage"
cp -p "${LIVE_APP}/.env.local" "${stage}/app/.env.local"
printf '%s\n' "$commit" >"${stage}/app/.git-commit"
# 曲库不进仓库。先从线上拿现成的，再补缺并逐首校验。
[ ! -d "${LIVE_APP}/public/bgm" ] ||
  cp -an "${LIVE_APP}/public/bgm/." "${stage}/app/public/bgm/" || true

cd "${stage}/app"
pnpm install --frozen-lockfile --prefer-offline
pnpm db:generate

# 线上数据库对应的结构：优先读上次同步时的记录，没有就从线上提交推算。
new_schema="$(node scripts/release-manifest.mjs schema --app "${stage}/app")"
live_schema="$(cat "$SCHEMA_FILE" 2>/dev/null || true)"
live_commit="$(cat "${LIVE_APP}/.git-commit" 2>/dev/null || true)"
if [ -z "$live_schema" ] && [ -n "$live_commit" ] &&
  git -C "$SOURCE_ROOT" cat-file -e "${live_commit}:app/scripts/db-push.mjs" 2>/dev/null; then
  mkdir -p "${stage}-live"
  git -C "$SOURCE_ROOT" archive "$live_commit" app/prisma app/scripts | tar -x -C "${stage}-live"
  live_schema="$(node scripts/release-manifest.mjs schema --app "${stage}-live/app")"
fi
# 构建前先看数据库能不能只做新增地升级，对不上就停下。这一步不改数据库。
if [ "$new_schema" != "$live_schema" ]; then
  log "核对数据库结构"
  pnpm db:migrate check || fail "数据库结构对不上，线上和数据库都没有改动"
fi
if [ "$new_schema" != "$live_schema" ] && [ "$SCHEMA_CHANGED" != "1" ]; then
  fail "数据库结构有变化或无法判断。请看 docs/modules/02-data-model.md，确认后加 SCHEMA_CHANGED=1 重新执行"
fi

node scripts/fetch-bgm.mjs
NODE_OPTIONS="--max-old-space-size=${BUILD_HEAP_MB}" pnpm build
for worker in screenplay asset; do
  pnpm "build:${worker}-worker"
done
if [ -f "${LIVE_APP}/build/market-guidance.cjs" ]; then
  node scripts/build-market-guidance.mjs
fi

if [ "$DRY_RUN" = "1" ]; then
  log "DRY_RUN=1，构建通过，没有改动线上"
  exit 0
fi

if [ "$new_schema" != "$live_schema" ]; then
  log "备份数据库，然后升级结构。会删除已有内容的版本会自动撤销并停下"
  APP_DIR="$LIVE_APP" bash deploy/backup.sh
  bash deploy/backup-verify.sh || fail "备份不能还原，没有升级数据库，线上未改动"
  pnpm db:migrate sync
  printf '%s\n' "$new_schema" >"$SCHEMA_FILE"
fi
# 自检会查数据库，要放在同步结构之后。
for worker in screenplay asset; do
  node --env-file=.env.local "build/${worker}-worker.cjs" --check
done

log "等待网页正在执行的生成任务结束"
node --env-file=.env.local scripts/release-drain.mjs --timeout "$DRAIN_TIMEOUT_SEC"

# --- 切换 ---
if ! stop_services; then
  start_services || true
  fail "服务没有在 ${STOP_TIMEOUT_SEC}s 内停下，已重新启动，线上内容未改动"
fi

switch_version() {
  swap_items "${stage}/app" "$previous" &&
    if [ "$SOURCE_ROOT" != "$LIVE_ROOT" ]; then
      # 线上目录不是 git 工作区时，把源码、静态文件和技能文档一并更新，只覆盖不删除。
      cp -a "${stage}/." "${LIVE_ROOT}/"
    else
      cp -an "${stage}/app/public/bgm/." "${LIVE_APP}/public/bgm/" || true
    fi &&
    keep_static "$previous" &&
    start_services &&
    verify_services "$commit"
}

if ! switch_version; then
  log "新版本没有正常运行，换回旧版本"
  stop_services || true
  swap_items "$previous" "${RELEASES_DIR}/failed-${STAMP}" || true
  start_services || true
  if verify_services "$live_commit"; then
    rmdir "$previous" 2>/dev/null || true
    fail "已换回旧版本并恢复运行。失败的版本留在 ${RELEASES_DIR}/failed-${STAMP}"
  fi
  fail "旧版本也没有恢复，请立即检查：journalctl -u ${WEB} -n 100 --no-pager"
fi

printf '%s\n' "$new_schema" >"$SCHEMA_FILE"
write_manifest "$previous"
for kind in previous replaced failed; do
  find "$RELEASES_DIR" -maxdepth 1 -type d -name "${kind}-*" | sort |
    head -n "-${KEEP_RELEASES}" | xargs -r rm -rf --
done
log "发布完成：${commit}。请提交 status/current-release.json"
