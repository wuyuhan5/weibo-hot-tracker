#!/usr/bin/env python3
"""
Fetch Weibo organic Top 10 hot search topics (excluding pinned & ad items)
and save hourly snapshots (09:00–24:00 Beijing Time) into data/YYYY-MM-DD.json.
Automatically retains only the most recent 5 days of records.

Zero third-party dependencies (Python 3.9+ standard library only).
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

CST = dt.timezone(dt.timedelta(hours=8))
REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "data"
DEFAULT_RETENTION_DAYS = 5

AD_LABELS = {"荐", "商", "广告", "推广"}
PINNED_MARKERS = ("置顶", "📌")
VALID_SLOTS = [f"{h:02d}:00" for h in range(9, 25)]

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/html;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}


def build_weibo_url(title: str) -> str:
    query = urllib.parse.quote(f"#{title}#")
    return f"https://s.weibo.com/weibo?q={query}"


def http_get(url: str, extra_headers: dict[str, str] | None = None, timeout: int = 18) -> str:
    req_headers = dict(HEADERS)
    if extra_headers:
        req_headers.update(extra_headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        charset = resp.headers.get_content_charset() or "utf-8"
        return raw.decode(charset, errors="replace")


def fetch_from_weibo_official() -> list[dict[str, Any]]:
    """Primary source: Weibo public side hotSearch JSON endpoint."""
    url = "https://weibo.com/ajax/side/hotSearch"
    text = http_get(
        url,
        extra_headers={
            "Referer": "https://weibo.com/",
            "X-Requested-With": "XMLHttpRequest",
        },
    )
    payload = json.loads(text)
    realtime = payload.get("data", {}).get("realtime", [])
    if not isinstance(realtime, list) or not realtime:
        raise RuntimeError("Weibo official endpoint returned empty realtime list")

    items: list[dict[str, Any]] = []
    for entry in realtime:
        if not isinstance(entry, dict):
            continue
        if entry.get("is_ad") == 1 or entry.get("ad_info") or entry.get("is_topic_ad") == 1:
            continue
        if entry.get("topic_ad") == 1 or entry.get("flag") == 16:
            continue

        label = str(entry.get("label_name") or entry.get("icon_desc") or "").strip()
        if label in AD_LABELS:
            continue

        title = str(entry.get("note") or entry.get("word") or "").strip()
        if not title or any(m in title for m in PINNED_MARKERS):
            continue

        hot_raw = entry.get("num") or entry.get("raw_hot") or 0
        try:
            hot = int(hot_raw)
        except (TypeError, ValueError):
            hot = 0

        items.append(
            {
                "rank": len(items) + 1,
                "title": title,
                "hot": hot,
                "label": label,
                "url": build_weibo_url(title),
            }
        )
        if len(items) == 10:
            break

    if len(items) < 10:
        raise RuntimeError(f"Weibo official returned only {len(items)} organic items")
    return items


def fetch_from_rebang_fallback() -> list[dict[str, Any]]:
    """Fallback source: rebang.vip Weibo hot search mirror."""
    url = "https://www.rebang.vip/weibo/hot-search"
    page = http_get(url, extra_headers={"Referer": "https://www.rebang.vip/"})
    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", page, flags=re.S | re.I)
    cleaned = re.sub(r"<[^>]+>", "\n", cleaned)
    cleaned = html.unescape(cleaned)
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in cleaned.splitlines()]
    lines = [ln for ln in lines if ln]

    items: list[dict[str, Any]] = []
    i = 0
    while i < len(lines) and len(items) < 10:
        line = lines[i]
        m = re.match(r"^(\d{1,2})\s+(.+?)\s+热度[：:]\s*([^\d]*)(\d+)$", line)
        if m:
            title = m.group(2).strip()
            label = m.group(3).strip()
            hot = int(m.group(4))
            if label not in AD_LABELS and not any(pm in title for pm in PINNED_MARKERS):
                items.append(
                    {
                        "rank": len(items) + 1,
                        "title": title,
                        "hot": hot,
                        "label": label,
                        "url": build_weibo_url(title),
                    }
                )
            i += 1
            continue

        if re.fullmatch(r"\d{1,2}", line) and i + 2 < len(lines):
            title = lines[i + 1]
            hm = re.match(r"^热度[：:]\s*([^\d]*)(\d+)$", lines[i + 2])
            if hm:
                label = hm.group(1).strip()
                hot = int(hm.group(2))
                if label not in AD_LABELS and not any(pm in title for pm in PINNED_MARKERS):
                    items.append(
                        {
                            "rank": len(items) + 1,
                            "title": title,
                            "hot": hot,
                            "label": label,
                            "url": build_weibo_url(title),
                        }
                    )
                i += 3
                continue
        i += 1

    if len(items) < 10:
        raise RuntimeError(f"Rebang fallback parsed only {len(items)} organic items")
    return items


def resolve_target_date_and_slot(now_cst: dt.datetime, manual_slot: str | None) -> tuple[str, str]:
    """
    Resolve which date file and hourly slot the run belongs to.
    Cross-midnight rule: 00:00–00:59 Beijing Time belongs to previous day's "24:00" slot.
    """
    if manual_slot:
        slot = manual_slot.strip()
        if slot not in VALID_SLOTS:
            raise ValueError(f"Invalid slot '{slot}'. Expected one of {VALID_SLOTS}")
        if slot == "24:00" and now_cst.hour == 0:
            target_date = (now_cst.date() - dt.timedelta(days=1)).isoformat()
        else:
            target_date = now_cst.date().isoformat()
        return target_date, slot

    hour = now_cst.hour
    if hour == 0:
        target_date = (now_cst.date() - dt.timedelta(days=1)).isoformat()
        return target_date, "24:00"
    if 9 <= hour <= 23:
        return now_cst.date().isoformat(), f"{hour:02d}:00"
    return now_cst.date().isoformat(), f"{hour:02d}:00"


def fetch_top10() -> tuple[list[dict[str, Any]], str]:
    errors: list[str] = []
    for source_name, fn in (
        ("weibo_official", fetch_from_weibo_official),
        ("rebang_fallback", fetch_from_rebang_fallback),
    ):
        try:
            items = fn()
            return items, source_name
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{source_name}: {exc}")
    raise RuntimeError("All data sources failed: " + " | ".join(errors))


def prune_old_snapshots(retain_days: int) -> list[str]:
    """Keep only the most recent `retain_days` daily JSON files and remove older ones."""
    if retain_days <= 0:
        return []
    day_files = sorted(DATA_DIR.glob("????-??-??.json"), key=lambda p: p.stem, reverse=True)
    removed: list[str] = []
    for stale in day_files[retain_days:]:
        stale.unlink(missing_ok=True)
        removed.append(stale.name)
    return removed


def save_snapshot(
    target_date: str,
    slot: str,
    items: list[dict[str, Any]],
    source: str,
    fetched_at: str,
    retain_days: int = DEFAULT_RETENTION_DAYS,
) -> list[str]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    day_file = DATA_DIR / f"{target_date}.json"

    if day_file.exists():
        day_data = json.loads(day_file.read_text(encoding="utf-8"))
    else:
        day_data = {
            "date": target_date,
            "timezone": "Asia/Shanghai",
            "slots": {},
        }

    slots = day_data.setdefault("slots", {})
    slots[slot] = {
        "slot": slot,
        "fetched_at": fetched_at,
        "source": source,
        "items": items,
    }
    day_data["slots"] = dict(sorted(slots.items(), key=lambda kv: kv[0]))
    day_data["updated_at"] = fetched_at

    day_file.write_text(json.dumps(day_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    removed = prune_old_snapshots(retain_days)

    dates = sorted(
        (p.stem for p in DATA_DIR.glob("????-??-??.json")),
        reverse=True,
    )
    index_data = {
        "dates": dates,
        "latest_date": dates[0] if dates else target_date,
        "updated_at": fetched_at,
        "retention_days": retain_days,
    }
    (DATA_DIR / "index.json").write_text(
        json.dumps(index_data, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return removed


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch Weibo organic Top 10 hot search.")
    parser.add_argument("--slot", default="", help="Optional slot override, e.g. 21:00 or 24:00")
    parser.add_argument(
        "--retain-days",
        type=int,
        default=DEFAULT_RETENTION_DAYS,
        help=f"Number of most recent days to retain (default: {DEFAULT_RETENTION_DAYS})",
    )
    args = parser.parse_args()

    now_cst = dt.datetime.now(CST)
    target_date, slot = resolve_target_date_and_slot(now_cst, args.slot or None)
    fetched_at = now_cst.strftime("%Y-%m-%d %H:%M:%S")

    items, source = fetch_top10()
    removed = save_snapshot(target_date, slot, items, source, fetched_at, retain_days=args.retain_days)

    print(f"[OK] Saved {len(items)} items for {target_date} slot {slot} via {source} at {fetched_at}")
    if removed:
        print(f"[PRUNE] Removed snapshots beyond {args.retain_days} days: {', '.join(removed)}")
    for item in items:
        tag = f" [{item['label']}]" if item["label"] else ""
        print(f"  {item['rank']:>2}. {item['title']}{tag} ({item['hot']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
