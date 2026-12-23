from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings, normalize_base_path
from backend.main import create_app, rate_limiter


def _make_settings(tmp_path: Path, base_path: str = "", dist_dir: Path | None = None) -> Settings:
    data_dir = tmp_path / "data"
    frontend_dist = dist_dir or (tmp_path / "dist")
    frontend_dist.mkdir(parents=True, exist_ok=True)
    index_html = frontend_dist / "index.html"
    if not index_html.exists():
        index_html.write_text(
            "<!doctype html><html><head><!--__APP_BASE__--><!--__APP_CONFIG__--></head><body>OK</body></html>",
            encoding="utf-8",
        )
    return Settings(
        data_dir=data_dir,
        db_path=data_dir / "nowcraft.db",
        uploads_dir=data_dir / "uploads",
        frontend_dist_dir=frontend_dist,
        base_path=normalize_base_path(base_path),
        admin_username="admin",
        admin_password="strong-password-123",
        secret_key="test-secret-key-with-sufficient-length",
        session_ttl_hours=24,
        max_upload_mb=2,
        cookie_secure="auto",
        log_level="info",
    )


@pytest.fixture(autouse=True)
def reset_limiter():
    rate_limiter.clear()
    yield
    rate_limiter.clear()


def test_normalize_base_path():
    assert normalize_base_path("") == ""
    assert normalize_base_path("/") == ""
    assert normalize_base_path("studio") == "/studio"
    assert normalize_base_path("/studio/") == "/studio"
    assert normalize_base_path("///a//b///") == "/a/b"


def test_health_and_public_site(tmp_path: Path):
    client = TestClient(create_app(_make_settings(tmp_path)))

    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "service": "nowcraft", "base_path": ""}

    site = client.get("/api/public/site")
    assert site.status_code == 200
    data = site.json()
    assert data["profile"]["brand_name"] == "NowCraft"
    assert len(data["services"]) == 4
    assert len(data["workflow"]) == 5
    assert len(data["pricing"]) == 3
    assert len(data["cases"]) == 4
    assert "wechat_qr_filename" not in data["profile"]


def test_inquiry_lifecycle_attachment_and_masking(tmp_path: Path):
    client = TestClient(create_app(_make_settings(tmp_path)))

    # Honeypot rejection
    bot_resp = client.post(
        "/api/inquiries",
        data={
            "project_type": "效率工具与自动化脚本",
            "title": "spam",
            "description": "this is spam message from a bot",
            "budget_range": "¥1,500 – ¥5,000",
            "timeline": "1 周内",
            "contact_name": "bot",
            "contact_method": "email",
            "contact_value": "bot@example.com",
            "website": "http://spam.invalid",
        },
    )
    assert bot_resp.status_code == 400

    # Unsupported file type rejected
    bad_file = client.post(
        "/api/inquiries",
        data={
            "project_type": "效率工具与自动化脚本",
            "title": "测试脚本需求",
            "description": "希望自动汇总每周导出的多份报表并标红异常数据。",
            "budget_range": "¥1,500 – ¥5,000",
            "timeline": "1 周内",
            "contact_name": "林先生",
            "contact_method": "wechat",
            "contact_value": "lin_dev_8899",
        },
        files={"attachment": ("evil.exe", b"mz", "application/octet-stream")},
    )
    assert bad_file.status_code == 400

    # Valid submission with attachment
    ok = client.post(
        "/api/inquiries",
        data={
            "project_type": "轻量业务系统与数据看板",
            "title": "门店预约与耗材台账",
            "description": "目前都在微信群和表格里登记，想做个简单的网页后台方便每天查库存和预约。",
            "target_users": "门店 5 位同事",
            "budget_range": "¥5,000 – ¥12,000",
            "timeline": "2–3 周",
            "contact_name": "林先生",
            "contact_method": "email",
            "contact_value": "lin@example.com",
        },
        files={"attachment": ("需求说明.txt", b"hello requirement", "text/plain")},
    )
    assert ok.status_code == 201
    created = ok.json()
    code = created["tracking_code"]
    assert code.startswith("NC-")
    assert created["has_attachment"] is True

    # Public tracking lookup masks contact value
    track = client.get(f"/api/inquiries/{code.lower()}")
    assert track.status_code == 200
    t_data = track.json()
    assert t_data["tracking_code"] == code
    assert t_data["contact_masked"] == "li***@example.com"
    assert "contact_value" not in t_data
    assert len(t_data["messages"]) == 1

    # Client follow-up message
    msg = client.post(f"/api/inquiries/{code}/messages", json={"content": "补充一下，需要支持导出 Excel。"})
    assert msg.status_code == 201

    # Admin login & inspect full inquiry + internal note hidden from public
    assert client.get("/api/admin/inquiries").status_code == 401
    login = client.post("/api/admin/login", json={"username": "admin", "password": "strong-password-123"})
    assert login.status_code == 200

    lst = client.get("/api/admin/inquiries", params={"status": "all", "q": "耗材"})
    assert lst.status_code == 200
    assert lst.json()["total"] == 1
    inq_id = lst.json()["items"][0]["id"]

    # Update status & internal notes
    patched = client.patch(
        f"/api/admin/inquiries/{inq_id}",
        json={"status": "reviewing", "internal_notes": "优先沟通库存字段", "public_note": "已开始评估，预计明早给原型建议。"},
    )
    assert patched.status_code == 200
    assert patched.json()["status"] == "reviewing"

    # Add internal-only note
    internal = client.post(
        f"/api/admin/inquiries/{inq_id}/messages",
        json={"content": "内部估算工期 10 天", "is_public": False},
    )
    assert internal.status_code == 201

    # Public tracking MUST NOT expose internal note
    track_after = client.get(f"/api/inquiries/{code}").json()
    assert track_after["status"] == "reviewing"
    assert all("内部估算" not in m["content"] for m in track_after["messages"])
    assert any("原型建议" in m["content"] for m in track_after["messages"])

    # Download attachment
    dl = client.get(f"/api/admin/inquiries/{inq_id}/attachment")
    assert dl.status_code == 200
    assert dl.content == b"hello requirement"

    # CSV export includes UTF-8 BOM
    csv_resp = client.get("/api/admin/inquiries/export.csv")
    assert csv_resp.status_code == 200
    assert csv_resp.content.startswith(b"\xef\xbb\xbf")
    assert "门店预约与耗材台账" in csv_resp.content.decode("utf-8-sig")

    # Delete inquiry removes attachment file on disk
    uploads_before = list((tmp_path / "data" / "uploads").glob("inq_*"))
    assert len(uploads_before) == 1
    assert client.delete(f"/api/admin/inquiries/{inq_id}").status_code == 200
    assert not uploads_before[0].exists()


def test_cms_cases_qr_and_password_revocation(tmp_path: Path):
    client = TestClient(create_app(_make_settings(tmp_path)))
    assert client.post("/api/admin/login", json={"username": "admin", "password": "strong-password-123"}).status_code == 200
    old_cookie = client.cookies.get("nowcraft_session")
    assert old_cookie

    # Update profile
    profile = client.get("/api/public/site").json()["profile"]
    profile["brand_name"] = "NowCraft Lab"
    profile["wechat_id"] = "my_real_wx"
    upd = client.put("/api/admin/site/profile", json=profile)
    assert upd.status_code == 200
    assert client.get("/api/public/site").json()["profile"]["brand_name"] == "NowCraft Lab"

    # Upload & fetch & delete QR image
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
    qr_up = client.post("/api/admin/site/qr", files={"file": ("wx.png", png_bytes, "image/png")})
    assert qr_up.status_code == 200
    assert client.get("/api/public/qr").status_code == 200
    assert client.delete("/api/admin/site/qr").status_code == 200
    assert client.get("/api/public/qr").status_code == 404

    # Case CRUD
    created_case = client.post(
        "/api/admin/cases",
        json={
            "title": "测试新案例",
            "category": "效率工具",
            "client_type": "个人商户",
            "delivery_days": "4 天",
            "problem": "手动整理订单太慢",
            "solution": "编写批处理工具",
            "outcome": "耗时减少 90%",
            "tags": ["Python", "CLI"],
            "sort_order": 0,
            "is_published": True,
        },
    )
    assert created_case.status_code == 201
    case_id = created_case.json()["id"]
    assert any(c["id"] == case_id for c in client.get("/api/public/site").json()["cases"])
    assert client.delete(f"/api/admin/cases/{case_id}").status_code == 200

    # Password change revokes old session cookie
    pw_resp = client.put(
        "/api/admin/password",
        json={"current_password": "strong-password-123", "new_password": "brand-new-password-456"},
    )
    assert pw_resp.status_code == 200
    assert client.get("/api/admin/me").status_code == 200

    stale_client = TestClient(create_app(_make_settings(tmp_path)))
    stale_client.cookies.set("nowcraft_session", old_cookie)
    assert stale_client.get("/api/admin/me").status_code == 401


def test_admin_login_rate_limit(tmp_path: Path):
    client = TestClient(create_app(_make_settings(tmp_path)))
    for _ in range(10):
        r = client.post("/api/admin/login", json={"username": "admin", "password": "wrong"})
        assert r.status_code == 401
    blocked = client.post("/api/admin/login", json={"username": "admin", "password": "wrong"})
    assert blocked.status_code == 429


def test_subpath_base_path_dual_mode(tmp_path: Path):
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")
    (assets_dir / "app.css").write_text("body{color:#000;}", encoding="utf-8")
    (dist_dir / "favicon.svg").write_text("<svg></svg>", encoding="utf-8")

    app = create_app(_make_settings(tmp_path, base_path="/studio", dist_dir=dist_dir))
    client = TestClient(app)

    # /studio -> 307 /studio/
    redir = client.get("/studio", follow_redirects=False)
    assert redir.status_code == 307
    assert redir.headers["location"] == "/studio/"

    # HTML injects <base href="/studio/" /> and window.__APP_CONFIG__
    html_resp = client.get("/studio/")
    assert html_resp.status_code == 200
    assert '<base href="/studio/" />' in html_resp.text
    assert '"basePath": "/studio"' in html_resp.text

    # Static assets served properly under BASE_PATH and proxy-stripped path
    js_prefixed = client.get("/studio/assets/app.js")
    assert js_prefixed.status_code == 200
    assert js_prefixed.text == "console.log('ok');"

    css_prefixed = client.get("/studio/assets/app.css")
    assert css_prefixed.status_code == 200
    assert css_prefixed.text == "body{color:#000;}"

    js_stripped = client.get("/assets/app.js")
    assert js_stripped.status_code == 200
    assert js_stripped.text == "console.log('ok');"

    fav = client.get("/studio/favicon.svg")
    assert fav.status_code == 200
    assert fav.text == "<svg></svg>"

    # Deep SPA route returns index.html with injected base href
    admin_html = client.get("/studio/admin")
    assert admin_html.status_code == 200
    assert '<base href="/studio/" />' in admin_html.text

    # Prefixed API works (proxy preserves /studio)
    r_prefixed = client.get("/studio/api/health")
    assert r_prefixed.status_code == 200
    assert r_prefixed.json()["base_path"] == "/studio"

    # Unprefixed API also works (proxy strips /studio, or Docker healthcheck)
    r_stripped = client.get("/api/health")
    assert r_stripped.status_code == 200
    assert r_stripped.json()["base_path"] == "/studio"

    # Admin login cookie scopes to /studio/
    login = client.post("/studio/api/admin/login", json={"username": "admin", "password": "strong-password-123"})
    assert login.status_code == 200
    set_cookie = login.headers.get("set-cookie", "")
    assert "Path=/studio/" in set_cookie
