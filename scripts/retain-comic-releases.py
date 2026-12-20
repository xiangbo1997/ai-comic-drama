#!/usr/bin/env python3
"""只沿当前上线记录向前保留两次完整回滚包，默认列出计划。"""
from pathlib import Path
import argparse
import fcntl
import json
import os
import re
import shutil
import subprocess

ROOT = Path("/backup")
APP = Path("/software/ai-comic-drama/app")


def inside(p):
    return p.resolve() == p and not p.is_symlink() and p.stat().st_uid == 0


def prune(write=False):
    records = {}
    for p in ROOT.glob("ai-comic-*-live-*"):
        result = p / "deploy-result.json"
        if not inside(p) or not result.is_file() or not inside(result):
            continue
        data = json.loads(result.read_text())
        if data.get("ok") is not True or data.get("backup") != str(p):
            continue
        if not data.get("version") or not data.get("build") or not data.get("previous"):
            continue
        previous = p / "previous.next"
        if not (previous / "BUILD_ID").is_file() or not inside(previous):
            continue
        if not (p / "previous-version").is_file() or data["previous"] != (p / "previous-version").read_text().strip():
            continue
        key = (data["version"], data["build"])
        if key in records:
            raise RuntimeError("发现重复部署记录，保留现有文件")
        records[key] = (p, (data["previous"], (previous / "BUILD_ID").read_text().strip()))
    version = (APP / ".git-commit").read_text().strip()
    key = (version, (APP / ".next/BUILD_ID").read_text().strip())
    chain = []
    while key in records:
        p, key = records.pop(key)
        chain.append(p)
    if len(chain) < 2:
        print("可验证的连续版本不足两份，保留已有包")
        return
    for p in chain[:2]:
        previous = p / "previous.next"
        if not all((previous / item).exists() for item in ["server", "static", "routes-manifest.json"]) or not (p / "previous-worker.cjs").is_file():
            raise RuntimeError("备份不完整，未清理")
        print("保留", p.name)
    health = json.loads(subprocess.check_output(["curl", "--max-time", "8", "-fsS", "http://127.0.0.1:3100/api/health"], timeout=12))
    if not health.get("ok") or health.get("commit") != version:
        raise RuntimeError("线上版本未就绪")
    for p in chain[:2]:
        cache = p / "previous.next/cache/webpack"
        if cache.is_dir() and inside(cache):
            for packed in cache.rglob("*.pack"):
                if packed.is_file() and inside(packed) and write:
                    packed.unlink()
    # 从最旧开始，遇到意外内容停止，避免误删其他业务备份。
    for p in reversed(chain[2:]):
        for file in p.iterdir():
            if not inside(file) or (file.name != "previous.next" and
                    (not file.is_file() or not re.fullmatch(r"(?:previous-version|previous-worker\.cjs|switch-web\.py|changes\.sha256|[\w-]+\.log|(?:deploy-result|asset-check|preview-health)\.json)", file.name))):
                raise RuntimeError("包中有额外文件，请先核对 " + str(file))
        print("过期", p.name)
        if write:
            shutil.rmtree(p)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not inside(ROOT) or os.getuid() != 0:
        raise RuntimeError("备份目录或执行身份不符")
    with (ROOT / ".ai-comic-deployment.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        prune(args.apply)
