from __future__ import annotations

import csv
import io
import json
import secrets
import sqlite3
from datetime import datetime, timezone
from typing import Any

from .schemas import STATUS_LABELS
from .security import TRACKING_ALPHABET


def generate_tracking_code(conn: sqlite3.Connection) -> str:
    date_part = datetime.now(timezone.utc).strftime("%Y%m%d")
    for _ in range(10):
        suffix = "".join(secrets.choice(TRACKING_ALPHABET) for _ in range(6))
        code = f"NC-{date_part}-{suffix}"
        row = conn.execute("SELECT 1 FROM inquiries WHERE tracking_code = ?", (code,)).fetchone()
        if not row:
            return code
    return f"NC-{date_part}-{secrets.token_hex(4).upper()}"


def mask_contact_value(method: str, value: str) -> str:
    v = (value or "").strip()
    if not v:
        return ""
    if "@" in v:
        local, domain = v.split("@", 1)
        if len(local) <= 2:
            masked_local = local[0] + "*"
        else:
            masked_local = local[:2] + "***"
        return f"{masked_local}@{domain}"
    if method == "phone" and len(v) >= 7:
        return f"{v[:3]}****{v[-4:]}"
    if len(v) <= 2:
        return v[0] + "*"
    if len(v) <= 5:
        return v[:2] + "***"
    return f"{v[:2]}***{v[-2:]}"


def row_to_case(row: sqlite3.Row) -> dict[str, Any]:
    try:
        tags = json.loads(row["tags_json"] or "[]")
        if not isinstance(tags, list):
            tags = []
    except json.JSONDecodeError:
        tags = []
    return {
        "id": row["id"],
        "title": row["title"],
        "category": row["category"],
        "client_type": row["client_type"],
        "delivery_days": row["delivery_days"],
        "problem": row["problem"],
        "solution": row["solution"],
        "outcome": row["outcome"],
        "tags": [str(t) for t in tags],
        "sort_order": row["sort_order"],
        "is_published": bool(row["is_published"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_inquiry_summary(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "tracking_code": row["tracking_code"],
        "project_type": row["project_type"],
        "title": row["title"],
        "description": row["description"],
        "target_users": row["target_users"],
        "budget_range": row["budget_range"],
        "timeline": row["timeline"],
        "contact_name": row["contact_name"],
        "contact_method": row["contact_method"],
        "contact_value": row["contact_value"],
        "status": row["status"],
        "status_label": STATUS_LABELS.get(row["status"], row["status"]),
        "internal_notes": row["internal_notes"],
        "has_attachment": bool(row["attachment_stored"]),
        "attachment_name": row["attachment_name"] or "",
        "attachment_size": row["attachment_size"] or 0,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _csv_safe(val: Any) -> str:
    text = "" if val is None else str(val)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def build_inquiries_csv(rows: list[sqlite3.Row]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "查询码",
            "状态",
            "项目类型",
            "需求标题",
            "目标用户",
            "预算区间",
            "期望周期",
            "联系人",
            "联系方式类型",
            "联系方式",
            "需求详情",
            "附件名",
            "内部备注",
            "提交时间",
            "更新时间",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                _csv_safe(r["tracking_code"]),
                _csv_safe(STATUS_LABELS.get(r["status"], r["status"])),
                _csv_safe(r["project_type"]),
                _csv_safe(r["title"]),
                _csv_safe(r["target_users"]),
                _csv_safe(r["budget_range"]),
                _csv_safe(r["timeline"]),
                _csv_safe(r["contact_name"]),
                _csv_safe(r["contact_method"]),
                _csv_safe(r["contact_value"]),
                _csv_safe(r["description"]),
                _csv_safe(r["attachment_name"] or ""),
                _csv_safe(r["internal_notes"]),
                _csv_safe(r["created_at"]),
                _csv_safe(r["updated_at"]),
            ]
        )
    # UTF-8 BOM so Microsoft Excel on Windows displays Chinese properly
    return ("\ufeff" + buf.getvalue()).encode("utf-8")
