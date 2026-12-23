from __future__ import annotations

import json
import mimetypes
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Receive, Scope, Send

from .config import Settings, get_settings
from .database import get_db, init_db, utc_now_iso
from .schemas import (
    AdminInquiryPatchRequest,
    AdminMessageRequest,
    CaseStudyPayload,
    FaqItem,
    LoginRequest,
    PasswordChangeRequest,
    PricingItem,
    ProfilePayload,
    PublicMessageRequest,
    ServiceItem,
    STATUS_LABELS,
    VALID_STATUSES,
    WorkflowItem,
)
from .security import (
    ALLOWED_IMAGE_EXTS,
    ALLOWED_INQUIRY_EXTS,
    SESSION_COOKIE_NAME,
    RateLimiter,
    _password_version,
    create_session_token,
    hash_password,
    sanitize_filename,
    validate_upload_ext,
    verify_password,
    verify_session_token,
)
from .services import (
    build_inquiries_csv,
    generate_tracking_code,
    mask_contact_value,
    row_to_case,
    row_to_inquiry_summary,
)

rate_limiter = RateLimiter()


class BasePathMiddleware:
    """Dual-mode subpath middleware.

    When BASE_PATH='/studio':
    - '/studio'          -> 307 redirect to '/studio/'
    - '/studio/api/...'  -> strips '/studio' before forwarding to FastAPI
    - '/api/...'         -> passes through unmodified (supports upstream proxy stripping
                            and container healthcheck on http://127.0.0.1:8000/api/health)
    """

    def __init__(self, app: ASGIApp, base_path: str) -> None:
        self.app = app
        self.base_path = base_path

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket") and self.base_path:
            path: str = scope.get("path", "")
            if path == self.base_path:
                response = RedirectResponse(url=f"{self.base_path}/", status_code=307)
                await response(scope, receive, send)
                return
            if path.startswith(self.base_path + "/"):
                new_scope = dict(scope)
                new_scope["path"] = path[len(self.base_path) :] or "/"
                raw_path = scope.get("raw_path")
                if isinstance(raw_path, (bytes, bytearray)):
                    bp_bytes = self.base_path.encode("utf-8")
                    if raw_path.startswith(bp_bytes + b"/"):
                        new_scope["raw_path"] = raw_path[len(bp_bytes) :] or b"/"
                # Keep root_path empty because base_path was already stripped from path;
                # otherwise Starlette's Mount("/assets", ...) computes the wrong subpath and returns 404.
                new_scope["root_path"] = ""
                await self.app(new_scope, receive, send)
                return
        await self.app(scope, receive, send)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip.strip()
    return request.client.host if request.client else "unknown"


def _is_secure_cookie(request: Request, settings: Settings) -> bool:
    if settings.cookie_secure == "true":
        return True
    if settings.cookie_secure == "false":
        return False
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    if proto:
        return proto == "https"
    return request.url.scheme == "https"


def _cookie_path(settings: Settings) -> str:
    return f"{settings.base_path}/" if settings.base_path else "/"


def _read_site_dict(conn: Any) -> dict[str, Any]:
    rows = conn.execute("SELECT key, value_json FROM site_settings").fetchall()
    data: dict[str, Any] = {}
    for row in rows:
        try:
            data[row["key"]] = json.loads(row["value_json"])
        except json.JSONDecodeError:
            data[row["key"]] = None
    return data


def _safe_remove_file(path: Path) -> None:
    try:
        if path.is_file():
            path.unlink()
    except OSError:
        pass


def create_app(override_settings: Settings | None = None) -> FastAPI:
    settings = override_settings or get_settings()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        init_db(settings)
        yield

    api = FastAPI(
        title="NowCraft API",
        version="1.0.0",
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )

    api.state.settings = settings

    # Make sure tables exist even when TestClient or tools inspect before lifespan
    init_db(settings)

    def get_app_settings() -> Settings:
        return api.state.settings

    def require_admin(request: Request) -> dict[str, Any]:
        s = get_app_settings()
        token = request.cookies.get(SESSION_COOKIE_NAME, "")
        payload = verify_session_token(token, s.secret_key)
        if not payload:
            raise HTTPException(status_code=401, detail="请先登录管理后台")
        username = payload.get("sub")
        ver = payload.get("ver")
        with get_db(s) as conn:
            row = conn.execute(
                "SELECT id, username, password_hash, updated_at FROM admin_users WHERE username = ?",
                (username,),
            ).fetchone()
        if not row or _password_version(row["password_hash"]) != ver:
            raise HTTPException(status_code=401, detail="登录状态已失效，请重新登录")
        return {"id": row["id"], "username": row["username"], "updated_at": row["updated_at"]}

    # ------------------------------------------------------------------
    # Public Endpoints
    # ------------------------------------------------------------------
    @api.get("/api/health")
    def health() -> dict[str, Any]:
        s = get_app_settings()
        return {"status": "ok", "service": "nowcraft", "base_path": s.base_path}

    @api.get("/api/public/site")
    def public_site() -> dict[str, Any]:
        s = get_app_settings()
        with get_db(s) as conn:
            settings_map = _read_site_dict(conn)
            case_rows = conn.execute(
                """
                SELECT * FROM case_studies
                WHERE is_published = 1
                ORDER BY sort_order ASC, id DESC
                """
            ).fetchall()
        profile = dict(settings_map.get("profile") or {})
        qr_file = profile.pop("wechat_qr_filename", "")
        profile["has_wechat_qr"] = bool(qr_file and (s.uploads_dir / Path(qr_file).name).is_file())
        return {
            "profile": profile,
            "services": settings_map.get("services") or [],
            "workflow": settings_map.get("workflow") or [],
            "pricing": settings_map.get("pricing") or [],
            "faqs": settings_map.get("faqs") or [],
            "cases": [row_to_case(r) for r in case_rows],
            "base_path": s.base_path,
            "max_upload_mb": s.max_upload_mb,
        }

    @api.get("/api/public/qr")
    def public_qr():
        s = get_app_settings()
        with get_db(s) as conn:
            row = conn.execute("SELECT value_json FROM site_settings WHERE key = 'profile'").fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="未配置二维码")
        try:
            profile = json.loads(row["value_json"])
        except json.JSONDecodeError:
            raise HTTPException(status_code=404, detail="未配置二维码")
        qr_name = Path(str(profile.get("wechat_qr_filename") or "")).name
        if not qr_name:
            raise HTTPException(status_code=404, detail="未配置二维码")
        target = (s.uploads_dir / qr_name).resolve()
        if not target.is_file() or target.parent != s.uploads_dir.resolve():
            raise HTTPException(status_code=404, detail="二维码文件不存在")
        media_type, _ = mimetypes.guess_type(str(target))
        return FileResponse(target, media_type=media_type or "image/png", headers={"Cache-Control": "public, max-age=300"})

    @api.post("/api/inquiries", status_code=201)
    async def create_inquiry(
        request: Request,
        project_type: str = Form(..., max_length=60),
        title: str = Form(..., max_length=120),
        description: str = Form(..., max_length=5000),
        target_users: str = Form("", max_length=200),
        budget_range: str = Form(..., max_length=80),
        timeline: str = Form(..., max_length=80),
        contact_name: str = Form(..., max_length=60),
        contact_method: str = Form(..., max_length=30),
        contact_value: str = Form(..., max_length=120),
        website: str = Form("", max_length=120),  # honeypot field
        attachment: UploadFile | None = File(default=None),
    ) -> dict[str, Any]:
        s = get_app_settings()
        ip = _client_ip(request)
        if not rate_limiter.allow("create_inquiry", ip, limit=12, window_seconds=600):
            raise HTTPException(status_code=429, detail="提交过于频繁，请稍后再试")

        # Honeypot check for bots
        if website.strip():
            raise HTTPException(status_code=400, detail="请求验证失败")

        project_type = project_type.strip()
        title = title.strip()
        description = description.strip()
        target_users = target_users.strip()
        budget_range = budget_range.strip()
        timeline = timeline.strip()
        contact_name = contact_name.strip()
        contact_method = contact_method.strip().lower()
        contact_value = contact_value.strip()

        if len(title) < 2:
            raise HTTPException(status_code=400, detail="请填写简洁明了的需求标题（至少 2 个字）")
        if len(description) < 10:
            raise HTTPException(status_code=400, detail="请简单描述您遇到的问题或期望效果（至少 10 个字）")
        if not contact_name or not contact_value:
            raise HTTPException(status_code=400, detail="请留下称呼和联系方式，方便我及时联系您")
        if contact_method not in {"wechat", "phone", "email", "telegram", "other"}:
            contact_method = "wechat"

        saved_name: str | None = None
        stored_name: str | None = None
        saved_size = 0
        saved_path: Path | None = None

        if attachment and attachment.filename:
            try:
                ext = validate_upload_ext(attachment.filename, ALLOWED_INQUIRY_EXTS)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            content = await attachment.read()
            if len(content) > s.max_upload_bytes:
                raise HTTPException(
                    status_code=400,
                    detail=f"附件大小不能超过 {s.max_upload_mb} MB",
                )
            if len(content) > 0:
                saved_name = sanitize_filename(attachment.filename)
                stored_name = f"inq_{secrets.token_hex(12)}{ext}"
                s.uploads_dir.mkdir(parents=True, exist_ok=True)
                saved_path = s.uploads_dir / stored_name
                saved_path.write_bytes(content)
                saved_size = len(content)

        now = utc_now_iso()
        try:
            with get_db(s) as conn:
                tracking_code = generate_tracking_code(conn)
                cur = conn.execute(
                    """
                    INSERT INTO inquiries
                        (tracking_code, project_type, title, description, target_users,
                         budget_range, timeline, contact_name, contact_method, contact_value,
                         status, internal_notes, attachment_name, attachment_stored, attachment_size,
                         created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', '', ?, ?, ?, ?, ?)
                    """,
                    (
                        tracking_code,
                        project_type,
                        title,
                        description,
                        target_users,
                        budget_range,
                        timeline,
                        contact_name,
                        contact_method,
                        contact_value,
                        saved_name,
                        stored_name,
                        saved_size,
                        now,
                        now,
                    ),
                )
                inquiry_id = cur.lastrowid
                conn.execute(
                    """
                    INSERT INTO inquiry_messages (inquiry_id, sender_role, content, is_public, created_at)
                    VALUES (?, 'studio', ?, 1, ?)
                    """,
                    (
                        inquiry_id,
                        "需求已收到。我通常会在 24 小时内阅读并给出初步评估或沟通建议，你可以随时凭此查询码查看进度或补充细节。",
                        now,
                    ),
                )
        except Exception:
            if saved_path:
                _safe_remove_file(saved_path)
            raise

        return {
            "tracking_code": tracking_code,
            "status": "new",
            "status_label": STATUS_LABELS["new"],
            "title": title,
            "project_type": project_type,
            "budget_range": budget_range,
            "timeline": timeline,
            "has_attachment": bool(stored_name),
            "attachment_name": saved_name or "",
            "created_at": now,
        }

    @api.get("/api/inquiries/{tracking_code}")
    def get_public_inquiry(tracking_code: str) -> dict[str, Any]:
        s = get_app_settings()
        code = tracking_code.strip().upper()
        with get_db(s) as conn:
            row = conn.execute(
                "SELECT * FROM inquiries WHERE UPPER(tracking_code) = ?",
                (code,),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="未找到该查询码对应的需求记录，请核对后重试")
            msgs = conn.execute(
                """
                SELECT id, sender_role, content, created_at
                FROM inquiry_messages
                WHERE inquiry_id = ? AND is_public = 1
                ORDER BY id ASC
                """,
                (row["id"],),
            ).fetchall()
        return {
            "tracking_code": row["tracking_code"],
            "project_type": row["project_type"],
            "title": row["title"],
            "description": row["description"],
            "target_users": row["target_users"],
            "budget_range": row["budget_range"],
            "timeline": row["timeline"],
            "contact_name": row["contact_name"],
            "contact_method": row["contact_method"],
            "contact_masked": mask_contact_value(row["contact_method"], row["contact_value"]),
            "status": row["status"],
            "status_label": STATUS_LABELS.get(row["status"], row["status"]),
            "has_attachment": bool(row["attachment_stored"]),
            "attachment_name": row["attachment_name"] or "",
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "messages": [dict(m) for m in msgs],
        }

    @api.post("/api/inquiries/{tracking_code}/messages", status_code=201)
    def post_client_message(
        tracking_code: str,
        payload: PublicMessageRequest,
        request: Request,
    ) -> dict[str, Any]:
        s = get_app_settings()
        ip = _client_ip(request)
        if not rate_limiter.allow("client_message", ip, limit=20, window_seconds=600):
            raise HTTPException(status_code=429, detail="留言过于频繁，请稍后再试")

        content = payload.content.strip()
        if not content:
            raise HTTPException(status_code=400, detail="留言内容不能为空")
        code = tracking_code.strip().upper()
        now = utc_now_iso()
        with get_db(s) as conn:
            row = conn.execute(
                "SELECT id, status FROM inquiries WHERE UPPER(tracking_code) = ?",
                (code,),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="未找到该查询码对应的需求记录")
            if row["status"] == "archived":
                raise HTTPException(status_code=400, detail="该需求单已归档，如需继续沟通请重新提交需求")
            cur = conn.execute(
                """
                INSERT INTO inquiry_messages (inquiry_id, sender_role, content, is_public, created_at)
                VALUES (?, 'client', ?, 1, ?)
                """,
                (row["id"], content, now),
            )
            conn.execute("UPDATE inquiries SET updated_at = ? WHERE id = ?", (now, row["id"]))
            msg_id = cur.lastrowid
        return {"id": msg_id, "sender_role": "client", "content": content, "created_at": now}

    # ------------------------------------------------------------------
    # Admin Auth Endpoints
    # ------------------------------------------------------------------
    @api.post("/api/admin/login")
    def admin_login(payload: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
        s = get_app_settings()
        ip = _client_ip(request)
        if not rate_limiter.allow("admin_login", ip, limit=10, window_seconds=600):
            raise HTTPException(status_code=429, detail="登录尝试过多，请 10 分钟后再试")
        with get_db(s) as conn:
            row = conn.execute(
                "SELECT id, username, password_hash FROM admin_users WHERE username = ?",
                (payload.username.strip(),),
            ).fetchone()
        if not row or not verify_password(payload.password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="用户名或密码错误")

        token = create_session_token(
            username=row["username"],
            password_hash=row["password_hash"],
            secret_key=s.secret_key,
            ttl_hours=s.session_ttl_hours,
        )
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            max_age=s.session_ttl_hours * 3600,
            httponly=True,
            samesite="lax",
            secure=_is_secure_cookie(request, s),
            path=_cookie_path(s),
        )
        return {"username": row["username"]}

    @api.post("/api/admin/logout")
    def admin_logout(response: Response) -> dict[str, str]:
        s = get_app_settings()
        response.delete_cookie(key=SESSION_COOKIE_NAME, path=_cookie_path(s))
        return {"status": "ok"}

    @api.get("/api/admin/me")
    def admin_me(admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
        return admin

    @api.put("/api/admin/password")
    def admin_change_password(
        payload: PasswordChangeRequest,
        request: Request,
        response: Response,
        admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        with get_db(s) as conn:
            row = conn.execute(
                "SELECT id, username, password_hash FROM admin_users WHERE id = ?",
                (admin["id"],),
            ).fetchone()
            if not row or not verify_password(payload.current_password, row["password_hash"]):
                raise HTTPException(status_code=400, detail="当前密码不正确")
            new_username = (payload.new_username or row["username"]).strip()
            if len(new_username) < 2:
                raise HTTPException(status_code=400, detail="用户名至少 2 个字符")
            new_hash = hash_password(payload.new_password)
            now = utc_now_iso()
            conn.execute(
                "UPDATE admin_users SET username = ?, password_hash = ?, updated_at = ? WHERE id = ?",
                (new_username, new_hash, now, row["id"]),
            )
        # Issue a fresh session cookie so the current admin stays logged in while old sessions die
        token = create_session_token(
            username=new_username,
            password_hash=new_hash,
            secret_key=s.secret_key,
            ttl_hours=s.session_ttl_hours,
        )
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            max_age=s.session_ttl_hours * 3600,
            httponly=True,
            samesite="lax",
            secure=_is_secure_cookie(request, s),
            path=_cookie_path(s),
        )
        return {"username": new_username, "updated_at": now}

    # ------------------------------------------------------------------
    # Admin CRM (Inquiries)
    # ------------------------------------------------------------------
    @api.get("/api/admin/inquiries")
    def list_inquiries(
        status: str = Query(default="all"),
        q: str = Query(default=""),
        limit: int = Query(default=50, ge=1, le=200),
        offset: int = Query(default=0, ge=0),
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        where_clauses: list[str] = []
        params: list[Any] = []
        if status and status != "all" and status in VALID_STATUSES:
            where_clauses.append("status = ?")
            params.append(status)
        if q.strip():
            like = f"%{q.strip()}%"
            where_clauses.append(
                "(tracking_code LIKE ? OR title LIKE ? OR contact_name LIKE ? OR contact_value LIKE ? OR description LIKE ?)"
            )
            params.extend([like, like, like, like, like])
        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        with get_db(s) as conn:
            total = conn.execute(f"SELECT COUNT(*) FROM inquiries {where_sql}", params).fetchone()[0]
            rows = conn.execute(
                f"SELECT * FROM inquiries {where_sql} ORDER BY id DESC LIMIT ? OFFSET ?",
                [*params, limit, offset],
            ).fetchall()
            count_rows = conn.execute(
                "SELECT status, COUNT(*) AS cnt FROM inquiries GROUP BY status"
            ).fetchall()
        counts = {k: 0 for k in STATUS_LABELS}
        all_count = 0
        for r in count_rows:
            counts[r["status"]] = r["cnt"]
            all_count += r["cnt"]
        counts["all"] = all_count

        return {
            "items": [row_to_inquiry_summary(r) for r in rows],
            "total": total,
            "counts": counts,
        }

    @api.get("/api/admin/inquiries/export.csv")
    def export_inquiries_csv(
        status: str = Query(default="all"),
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> Response:
        s = get_app_settings()
        with get_db(s) as conn:
            if status and status != "all" and status in VALID_STATUSES:
                rows = conn.execute(
                    "SELECT * FROM inquiries WHERE status = ? ORDER BY id DESC",
                    (status,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM inquiries ORDER BY id DESC").fetchall()
        csv_bytes = build_inquiries_csv(rows)
        return Response(
            content=csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="nowcraft-inquiries.csv"'},
        )

    @api.get("/api/admin/inquiries/{inquiry_id}")
    def get_admin_inquiry(
        inquiry_id: int,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        with get_db(s) as conn:
            row = conn.execute("SELECT * FROM inquiries WHERE id = ?", (inquiry_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="需求单不存在")
            msgs = conn.execute(
                """
                SELECT id, sender_role, content, is_public, created_at
                FROM inquiry_messages
                WHERE inquiry_id = ?
                ORDER BY id ASC
                """,
                (inquiry_id,),
            ).fetchall()
        item = row_to_inquiry_summary(row)
        item["messages"] = [
            {
                "id": m["id"],
                "sender_role": m["sender_role"],
                "content": m["content"],
                "is_public": bool(m["is_public"]),
                "created_at": m["created_at"],
            }
            for m in msgs
        ]
        return item

    @api.patch("/api/admin/inquiries/{inquiry_id}")
    def patch_admin_inquiry(
        inquiry_id: int,
        payload: AdminInquiryPatchRequest,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        now = utc_now_iso()
        with get_db(s) as conn:
            row = conn.execute("SELECT * FROM inquiries WHERE id = ?", (inquiry_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="需求单不存在")
            new_status = payload.status if payload.status is not None else row["status"]
            new_notes = payload.internal_notes if payload.internal_notes is not None else row["internal_notes"]
            conn.execute(
                "UPDATE inquiries SET status = ?, internal_notes = ?, updated_at = ? WHERE id = ?",
                (new_status, new_notes, now, inquiry_id),
            )
            if payload.public_note and payload.public_note.strip():
                conn.execute(
                    """
                    INSERT INTO inquiry_messages (inquiry_id, sender_role, content, is_public, created_at)
                    VALUES (?, 'studio', ?, 1, ?)
                    """,
                    (inquiry_id, payload.public_note.strip(), now),
                )
        return get_admin_inquiry(inquiry_id, _admin)

    @api.post("/api/admin/inquiries/{inquiry_id}/messages", status_code=201)
    def post_admin_message(
        inquiry_id: int,
        payload: AdminMessageRequest,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        content = payload.content.strip()
        if not content:
            raise HTTPException(status_code=400, detail="消息内容不能为空")
        now = utc_now_iso()
        with get_db(s) as conn:
            row = conn.execute("SELECT id FROM inquiries WHERE id = ?", (inquiry_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="需求单不存在")
            cur = conn.execute(
                """
                INSERT INTO inquiry_messages (inquiry_id, sender_role, content, is_public, created_at)
                VALUES (?, 'studio', ?, ?, ?)
                """,
                (inquiry_id, content, 1 if payload.is_public else 0, now),
            )
            conn.execute("UPDATE inquiries SET updated_at = ? WHERE id = ?", (now, inquiry_id))
            msg_id = cur.lastrowid
        return {
            "id": msg_id,
            "sender_role": "studio",
            "content": content,
            "is_public": payload.is_public,
            "created_at": now,
        }

    @api.get("/api/admin/inquiries/{inquiry_id}/attachment")
    def download_inquiry_attachment(
        inquiry_id: int,
        _admin: dict[str, Any] = Depends(require_admin),
    ):
        s = get_app_settings()
        with get_db(s) as conn:
            row = conn.execute(
                "SELECT attachment_name, attachment_stored FROM inquiries WHERE id = ?",
                (inquiry_id,),
            ).fetchone()
        if not row or not row["attachment_stored"]:
            raise HTTPException(status_code=404, detail="该需求单没有附件")
        stored_name = Path(row["attachment_stored"]).name
        target = (s.uploads_dir / stored_name).resolve()
        if not target.is_file() or target.parent != s.uploads_dir.resolve():
            raise HTTPException(status_code=404, detail="附件文件不存在")
        dl_name = sanitize_filename(row["attachment_name"] or stored_name)
        return FileResponse(target, filename=dl_name, media_type="application/octet-stream")

    @api.delete("/api/admin/inquiries/{inquiry_id}")
    def delete_admin_inquiry(
        inquiry_id: int,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, str]:
        s = get_app_settings()
        with get_db(s) as conn:
            row = conn.execute(
                "SELECT attachment_stored FROM inquiries WHERE id = ?",
                (inquiry_id,),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="需求单不存在")
            stored_name = row["attachment_stored"]
            conn.execute("DELETE FROM inquiries WHERE id = ?", (inquiry_id,))
        if stored_name:
            _safe_remove_file(s.uploads_dir / Path(stored_name).name)
        return {"status": "deleted"}

    # ------------------------------------------------------------------
    # Admin CMS (Site Settings & Case Studies)
    # ------------------------------------------------------------------
    @api.put("/api/admin/site/{section}")
    async def update_site_section(
        section: str,
        request: Request,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        body = await request.json()
        try:
            if section == "profile":
                validated = ProfilePayload.model_validate(body).model_dump()
                # Preserve existing uploaded QR filename if caller omitted it
                with get_db(s) as conn:
                    prev_row = conn.execute(
                        "SELECT value_json FROM site_settings WHERE key = 'profile'"
                    ).fetchone()
                    if prev_row and not validated.get("wechat_qr_filename"):
                        prev = json.loads(prev_row["value_json"])
                        validated["wechat_qr_filename"] = prev.get("wechat_qr_filename", "")
            elif section == "services":
                if not isinstance(body, list):
                    raise ValueError("服务列表必须是数组")
                validated = [ServiceItem.model_validate(item).model_dump() for item in body]
            elif section == "workflow":
                if not isinstance(body, list):
                    raise ValueError("流程列表必须是数组")
                validated = [WorkflowItem.model_validate(item).model_dump() for item in body]
            elif section == "pricing":
                if not isinstance(body, list):
                    raise ValueError("价格列表必须是数组")
                validated = [PricingItem.model_validate(item).model_dump() for item in body]
            elif section == "faqs":
                if not isinstance(body, list):
                    raise ValueError("FAQ 列表必须是数组")
                validated = [FaqItem.model_validate(item).model_dump() for item in body]
            else:
                raise HTTPException(status_code=404, detail="未知的站点配置模块")
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"配置格式错误: {exc}") from exc

        now = utc_now_iso()
        with get_db(s) as conn:
            conn.execute(
                """
                INSERT INTO site_settings (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (section, json.dumps(validated, ensure_ascii=False), now),
            )
        return {"section": section, "data": validated, "updated_at": now}

    @api.post("/api/admin/site/qr")
    async def upload_wechat_qr(
        file: UploadFile = File(...),
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        try:
            ext = validate_upload_ext(file.filename or "", ALLOWED_IMAGE_EXTS)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        content = await file.read()
        if not content:
            raise HTTPException(status_code=400, detail="上传文件为空")
        if len(content) > min(s.max_upload_bytes, 5 * 1024 * 1024):
            raise HTTPException(status_code=400, detail="二维码图片大小不能超过 5 MB")

        new_filename = f"qr_{secrets.token_hex(8)}{ext}"
        s.uploads_dir.mkdir(parents=True, exist_ok=True)
        (s.uploads_dir / new_filename).write_bytes(content)

        now = utc_now_iso()
        old_filename = ""
        with get_db(s) as conn:
            row = conn.execute("SELECT value_json FROM site_settings WHERE key = 'profile'").fetchone()
            profile = json.loads(row["value_json"]) if row else {}
            old_filename = str(profile.get("wechat_qr_filename") or "")
            profile["wechat_qr_filename"] = new_filename
            conn.execute(
                """
                INSERT INTO site_settings (key, value_json, updated_at)
                VALUES ('profile', ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (json.dumps(profile, ensure_ascii=False), now),
            )
        if old_filename:
            _safe_remove_file(s.uploads_dir / Path(old_filename).name)
        return {"has_wechat_qr": True, "filename": new_filename}

    @api.delete("/api/admin/site/qr")
    def delete_wechat_qr(_admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
        s = get_app_settings()
        now = utc_now_iso()
        old_filename = ""
        with get_db(s) as conn:
            row = conn.execute("SELECT value_json FROM site_settings WHERE key = 'profile'").fetchone()
            profile = json.loads(row["value_json"]) if row else {}
            old_filename = str(profile.get("wechat_qr_filename") or "")
            profile["wechat_qr_filename"] = ""
            conn.execute(
                """
                INSERT INTO site_settings (key, value_json, updated_at)
                VALUES ('profile', ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (json.dumps(profile, ensure_ascii=False), now),
            )
        if old_filename:
            _safe_remove_file(s.uploads_dir / Path(old_filename).name)
        return {"has_wechat_qr": False}

    @api.get("/api/admin/cases")
    def list_admin_cases(_admin: dict[str, Any] = Depends(require_admin)) -> list[dict[str, Any]]:
        s = get_app_settings()
        with get_db(s) as conn:
            rows = conn.execute("SELECT * FROM case_studies ORDER BY sort_order ASC, id DESC").fetchall()
        return [row_to_case(r) for r in rows]

    @api.post("/api/admin/cases", status_code=201)
    def create_case(
        payload: CaseStudyPayload,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        now = utc_now_iso()
        tags = [t.strip() for t in payload.tags if t.strip()][:10]
        with get_db(s) as conn:
            cur = conn.execute(
                """
                INSERT INTO case_studies
                    (title, category, client_type, delivery_days, problem, solution, outcome,
                     tags_json, sort_order, is_published, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.title.strip(),
                    payload.category.strip(),
                    payload.client_type.strip(),
                    payload.delivery_days.strip(),
                    payload.problem.strip(),
                    payload.solution.strip(),
                    payload.outcome.strip(),
                    json.dumps(tags, ensure_ascii=False),
                    payload.sort_order,
                    1 if payload.is_published else 0,
                    now,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM case_studies WHERE id = ?", (cur.lastrowid,)).fetchone()
        return row_to_case(row)

    @api.put("/api/admin/cases/{case_id}")
    def update_case(
        case_id: int,
        payload: CaseStudyPayload,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, Any]:
        s = get_app_settings()
        now = utc_now_iso()
        tags = [t.strip() for t in payload.tags if t.strip()][:10]
        with get_db(s) as conn:
            exists = conn.execute("SELECT id FROM case_studies WHERE id = ?", (case_id,)).fetchone()
            if not exists:
                raise HTTPException(status_code=404, detail="案例不存在")
            conn.execute(
                """
                UPDATE case_studies
                SET title = ?, category = ?, client_type = ?, delivery_days = ?,
                    problem = ?, solution = ?, outcome = ?, tags_json = ?,
                    sort_order = ?, is_published = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    payload.title.strip(),
                    payload.category.strip(),
                    payload.client_type.strip(),
                    payload.delivery_days.strip(),
                    payload.problem.strip(),
                    payload.solution.strip(),
                    payload.outcome.strip(),
                    json.dumps(tags, ensure_ascii=False),
                    payload.sort_order,
                    1 if payload.is_published else 0,
                    now,
                    case_id,
                ),
            )
            row = conn.execute("SELECT * FROM case_studies WHERE id = ?", (case_id,)).fetchone()
        return row_to_case(row)

    @api.delete("/api/admin/cases/{case_id}")
    def delete_case(
        case_id: int,
        _admin: dict[str, Any] = Depends(require_admin),
    ) -> dict[str, str]:
        s = get_app_settings()
        with get_db(s) as conn:
            cur = conn.execute("DELETE FROM case_studies WHERE id = ?", (case_id,))
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="案例不存在")
        return {"status": "deleted"}

    # ------------------------------------------------------------------
    # Static Frontend & SPA Fallback (runtime BASE_PATH injection)
    # ------------------------------------------------------------------
    dist_dir = settings.frontend_dist_dir
    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        api.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    def _render_spa_html() -> HTMLResponse:
        s = get_app_settings()
        index_file = s.frontend_dist_dir / "index.html"
        if not index_file.is_file():
            return HTMLResponse(
                "<h1>NowCraft Backend Running</h1><p>Frontend bundle not built yet. Run <code>npm run build</code> in <code>frontend/</code>.</p>",
                status_code=200,
            )
        html = index_file.read_text(encoding="utf-8")
        base_href = f"{s.base_path}/" if s.base_path else "/"
        app_config = json.dumps({"basePath": s.base_path}, ensure_ascii=False)
        html = html.replace("<!--__APP_BASE__-->", f'<base href="{base_href}" />')
        html = html.replace(
            "<!--__APP_CONFIG__-->",
            f"<script>window.__APP_CONFIG__={app_config};</script>",
        )
        return HTMLResponse(html, headers={"Cache-Control": "no-cache, no-store, must-revalidate"})

    @api.get("/{full_path:path}")
    def spa_fallback(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        s = get_app_settings()
        # Serve direct root static files if present (e.g. favicon.svg, robots.txt)
        if full_path:
            candidate = (s.frontend_dist_dir / full_path).resolve()
            dist_root = s.frontend_dist_dir.resolve()
            if (
                candidate.is_file()
                and dist_root in candidate.parents
                and candidate.name != "index.html"
            ):
                return FileResponse(candidate)
        return _render_spa_html()

    # Wrap with BasePathMiddleware so subpath & proxy-stripped requests both work
    return BasePathMiddleware(api, settings.base_path)


app = create_app()
