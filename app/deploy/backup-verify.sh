#!/usr/bin/env bash
#
# 备份恢复演练：把最近一份数据库备份还原到临时库，核对表和数据，然后删除临时库。
# 不读写线上库的数据，建议每月跑一次，以及每次改数据库结构前跑一次。
#
# 用法：bash app/deploy/backup-verify.sh [备份文件]
# 可用环境变量：BACKUP_DIR / PG_CONTAINER / PGUSER

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/backup}"
PG_CONTAINER="${PG_CONTAINER:-comic-postgres}"
PGUSER="${PGUSER:-$(docker exec "$PG_CONTAINER" printenv POSTGRES_USER || echo postgres)}"
FILE="${1:-$(find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.sql.gz' | sort | tail -1)}"
DB="comic_restore_check_$$"

fail() { echo "!! $*" >&2; exit 1; }
sql() { docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -qAt -U "$PGUSER" "$@"; }

[ -s "$FILE" ] || fail "没有找到数据库备份"
gzip -t "$FILE" || fail "备份文件损坏：${FILE}"

sql -d postgres -c "CREATE DATABASE ${DB}"
trap 'sql -d postgres -c "DROP DATABASE IF EXISTS ${DB}"' EXIT
echo "还原 ${FILE} 到临时库 ${DB}"
gunzip -c "$FILE" | sql -d "$DB" >/dev/null || fail "还原失败"

tables="$(sql -d "$DB" -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")"
users="$(sql -d "$DB" -c 'SELECT count(*) FROM "User"')"
credits="$(sql -d "$DB" -c 'SELECT count(*) FROM "CreditTransaction"')"
[ "$tables" -gt 0 ] && [ "$users" -gt 0 ] || fail "还原后没有数据"
echo "备份可用：${tables} 张表，${users} 个用户，${credits} 条积分流水"
