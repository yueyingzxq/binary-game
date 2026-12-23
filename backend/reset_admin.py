"""Emergency CLI helper to reset the admin username/password in SQLite.

Usage:
    python -m backend.reset_admin <username> <password>
"""

from __future__ import annotations

import sys

from .config import get_settings
from .database import get_db, init_db, utc_now_iso
from .security import hash_password


def main() -> int:
    if len(sys.argv) != 3:
        print("用法: python -m backend.reset_admin <username> <password>", file=sys.stderr)
        return 1
    username = sys.argv[1].strip()
    password = sys.argv[2]
    if len(username) < 2 or len(password) < 6:
        print("错误: 用户名至少 2 个字符，密码至少 6 个字符。", file=sys.stderr)
        return 1

    settings = get_settings()
    init_db(settings)
    pw_hash = hash_password(password)
    now = utc_now_iso()
    with get_db(settings) as conn:
        row = conn.execute("SELECT id FROM admin_users ORDER BY id ASC LIMIT 1").fetchone()
        if row:
            conn.execute(
                "UPDATE admin_users SET username = ?, password_hash = ?, updated_at = ? WHERE id = ?",
                (username, pw_hash, now, row["id"]),
            )
        else:
            conn.execute(
                "INSERT INTO admin_users (username, password_hash, updated_at) VALUES (?, ?, ?)",
                (username, pw_hash, now),
            )
    print(f"管理员账号已重置为: {username}（所有旧登录会话已自动失效）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
