#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""小米账号同步桥。后台按健康与运动游标读取变化，保留手动校对入口。"""

import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent
UPSTREAM_ROOT = PROJECT_ROOT / "tools" / "mihealth-api"


def watch(worker, families):
    # SDK 的 on_page 不包含最后一页，直接按页取数，落库后才推进各自的游标。
    client = worker._client()
    client.max_retries = 1
    client.timeout = 12
    store = worker.db
    counts = {}
    for family, (endpoint, field, kind) in families.items():
        state = "wm_" + family
        cursor = store.get_state(state)
        if not cursor:
            cursor = client.get_max_watermark(kind)
            if not cursor:
                raise ValueError("missing initial watermark")
            # 先记住云端边界，再回填，回填期间上传的记录仍可从边界继续读取。
            end = int(time.time() * 1000)
            start = end - 48 * 3600000
            if family == "fitness":
                for key in ("sleep", "steps", "valid_stand"):
                    page = client.get_fitness_data_all(key, start, end,
                        on_page=lambda rows, *_: store.upsert("fitness", key, rows))
                    if page.get("has_more"):
                        raise ValueError("incomplete baseline")
            else:
                page = client.get_sport_records_all(start, end,
                    on_page=lambda rows, *_: worker._upsert_sport(rows))
                if page.get("has_more"):
                    raise ValueError("incomplete baseline")
            store.set_state(state, last_wm=cursor)
        counts[family] = 0
        for _ in range(30):
            response = client.call(endpoint, {"data": json.dumps({"waterMark": cursor}, separators=(",", ":"))})
            if response.get("code", 0) != 0:
                raise ValueError("unexpected response")
            page = response["result"]
            rows = page[field]
            more = page["has_more"]
            nxt = page["watermark"]
            if not isinstance(rows, list) or not isinstance(more, bool) or not isinstance(nxt, int):
                raise ValueError("invalid page")
            groups = {}
            for row in rows:
                if not row.get("time") or not row.get("key"):
                    raise ValueError("invalid observation")
                groups.setdefault(row["key"], []).append(row)
            for key, batch in groups.items():
                store.upsert(family, key, batch)
            counts[family] += len(rows)
            if nxt and nxt != cursor:
                store.set_state(state, last_wm=nxt)
                cursor = nxt
            elif more:
                raise ValueError("stalled cursor")
            if not more:
                break
        else:
            counts["pending"] = True
    if not counts.get("pending"):
        store.set_state("watch", last_ts=int(time.time()))
    print(json.dumps(counts))
    return 3 if counts.get("pending") else 0


def main() -> int:
    if (len(sys.argv) not in (2, 3) or
            not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", sys.argv[1]) or
            (len(sys.argv) == 3 and sys.argv[2] not in ("--quick", "--watch"))):
        print("用法：python scripts/mihealth-sync.py <personId> [--quick|--watch]", file=sys.stderr)
        return 2

    person_id = sys.argv[1]
    quick = sys.argv[2:] == ["--quick"]
    config_path = PROJECT_ROOT / "data" / person_id / "config" / "mihealth.json"
    if not config_path.is_file():
        print("缺少小米运动健康账号配置文件。", file=sys.stderr)
        return 2
    config = json.loads(config_path.read_text(encoding="utf-8"))
    account = config.get("account")
    password = config.get("password")
    if not isinstance(account, str) or not account.strip() or not isinstance(password, str) or not password:
        print("请先填写 mihealth.json 中的 account 和 password。", file=sys.stderr)
        return 2
    if not (UPSTREAM_ROOT / "login.py").is_file() or not (UPSTREAM_ROOT / "sync.py").is_file():
        print("缺少 tools/mihealth-api，请先按 health_tools/README.md 安装同步依赖。", file=sys.stderr)
        return 2

    local_dependencies = UPSTREAM_ROOT / ".deps"
    if local_dependencies.is_dir():
        sys.path.insert(0, str(local_dependencies))
    sys.path.insert(0, str(UPSTREAM_ROOT))
    import login  # type: ignore[import-not-found]
    import sync  # type: ignore[import-not-found]

    health_root = PROJECT_ROOT / "data" / person_id / "health" / "mihealth"
    health_root.mkdir(parents=True, exist_ok=True)
    db_path = health_root / "mihealth.db"
    legacy_session_path = health_root / "session.json"
    first_sync = not db_path.exists()
    if quick and first_sync:
        print("尚无初始数据，等待后台首次完整同步。", file=sys.stderr)
        return 1

    # 将旧版独立会话迁入账号配置；确认令牌已落盘后删除旧文件。
    if legacy_session_path.is_file():
        legacy = json.loads(legacy_session_path.read_text(encoding="utf-8"))
        required = ("ssecurity", "service_token", "cuser_id")
        if not all(config.get(key) for key in required) or (legacy.get("pass_token") and not config.get("pass_token")):
            login.save_session(str(config_path), legacy)
            config = json.loads(config_path.read_text(encoding="utf-8"))
        if all(config.get(key) for key in required) and (not legacy.get("pass_token") or config.get("pass_token")):
            legacy_session_path.unlink()

    if not all(config.get(key) for key in ("ssecurity", "service_token", "cuser_id")):
        session = login.login_with_password(account, password)
        login.save_session(str(config_path), session)

    def refresh(client):
        try:
            saved = json.loads(config_path.read_text(encoding="utf-8"))
            session = login.refresh_session(saved, str(config_path))
        except login.LoginError:
            session = login.login_with_password(account, password)
            login.save_session(str(config_path), session)
        client.reload_credentials(session["ssecurity"], session["service_token"], session["cuser_id"])
        return True

    worker = sync.Syncer(str(db_path), workers=2, min_interval=0.4,
                         refresh=refresh, config_path=str(config_path))
    try:
        if sys.argv[2:] == ["--watch"]:
            return watch(worker, sync.WM_FAMILIES)
        if quick:
            # 仅补拉行为时间线需要的观测，不改水位游标，也不扫描全部类别。
            now = int(time.time() * 1000)
            start = now - 48 * 3600 * 1000

            def refresh_fitness(key):
                client = worker._client()
                def save_page(batch, _next_key, _page):
                    if batch:
                        worker.db.upsert("fitness", key, batch)
                try:
                    result = worker._guard(client.get_fitness_data_all, key, start, now,
                                           max_pages=100, on_page=save_page)
                except Exception as exc:
                    detail = str(exc)
                    category = (re.match(r"HTTP \d{3}", detail).group(0)
                                if re.match(r"HTTP \d{3}", detail)
                                else "network_retry_exhausted" if detail.startswith("request failed after")
                                else type(exc).__name__)
                    raise RuntimeError(f"{key} 补拉失败：{category}") from None
                if result.get("has_more"):
                    raise RuntimeError(f"{key} 最近 48 小时数据超过分页上限")

            def refresh_sport():
                client = worker._client()
                def save_page(batch, _next_key, _page):
                    if batch:
                        worker._upsert_sport(batch)
                try:
                    result = worker._guard(client.get_sport_records_all, start, now,
                                           max_pages=50, on_page=save_page)
                except Exception as exc:
                    detail = str(exc)
                    category = (re.match(r"HTTP \d{3}", detail).group(0)
                                if re.match(r"HTTP \d{3}", detail)
                                else "network_retry_exhausted" if detail.startswith("request failed after")
                                else type(exc).__name__)
                    raise RuntimeError(f"sport 补拉失败：{category}") from None
                if result.get("has_more"):
                    raise RuntimeError("运动记录最近 48 小时数据超过分页上限")

            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(refresh_fitness, key)
                           for key in ("sleep", "steps", "valid_stand")]
                futures.append(pool.submit(refresh_sport))
                for future in as_completed(futures):
                    future.result()
        elif first_sync:
            worker.backfill(keys=["steps", "sleep", "valid_stand"], days=8)
            worker.incremental(hours=72)
        else:
            worker.incremental(hours=72)
    finally:
        worker.db.close()
    print("小米运动健康同步完成。")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"小米运动健康同步失败：{str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__}。若需验证码或二次验证，请通过上游登录界面完成。", file=sys.stderr)
        raise SystemExit(1) from None
