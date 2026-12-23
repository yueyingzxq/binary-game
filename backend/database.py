from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from .config import Settings
from .security import hash_password


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


DEFAULT_PROFILE: dict[str, Any] = {
    "brand_name": "NowCraft",
    "brand_subtitle": "聚焦当下 · 做有用的软件",
    "hero_badge": "本月开放 2 个定制档期 · 1 对 1 直接沟通",
    "hero_title": "把你的真实业务痛点，\n变成现在就能用的软件。",
    "hero_desc": (
        "没有冗余的售前话术和层层转述。由我亲自与你沟通业务细节，"
        "结合 AI 工程加速快速落地——小而准、可交付源码、可部署在你自己的服务器上。"
    ),
    "availability_status": "接单中",
    "wechat_id": "nowcraft_dev",
    "wechat_qr_filename": "",
    "email": "hello@example.com",
    "telegram": "@nowcraft_dev",
    "working_hours": "工作日 09:30 - 21:30 (微信/邮件 24h 内响应)",
    "location": "远程协作 · 面向个人与小微团队",
    "footer_note": "NowCraft · 聚焦当下，做长期有用的小工具与业务系统。",
}

DEFAULT_SERVICES: list[dict[str, Any]] = [
    {
        "id": "automation",
        "icon": "terminal",
        "title": "效率工具与自动化脚本",
        "subtitle": "把重复的手工操作交给程序",
        "description": "针对 Excel/CSV 批量对账、报表自动汇总、多平台数据搬运、定时提醒等高频琐事，快速做出开箱即用的工具。",
        "examples": ["多表自动核对与异常高亮", "定期抓取与日报推送", "本地批处理桌面小工具"],
        "typical_days": "3–7 天",
    },
    {
        "id": "internal_sys",
        "icon": "layout",
        "title": "轻量业务系统与数据看板",
        "subtitle": "告别混乱的群聊与表格版本",
        "description": "围绕订单跟进、客户台账、耗材库存、审批记录等核心流程，量身定制操作简单、权限清晰的 Web 后台。",
        "examples": ["进销存/耗材管理台账", "订单报价与回款追踪", "经营核心指标可视化看板"],
        "typical_days": "1–3 周",
    },
    {
        "id": "website",
        "icon": "globe",
        "title": "品牌官网、表单与预约站",
        "subtitle": "清楚讲明你是做什么的，接住每个咨询",
        "description": "为个人工作室、门店与小微企业构建加载快、质感稳、手机端好用的展示站与客户自助提交/进度查询入口。",
        "examples": ["定制咨询与需求采集站", "服务预约与单号查询", "轻量产品落地页与文档站"],
        "typical_days": "5–14 天",
    },
    {
        "id": "ai_workflow",
        "icon": "cpu",
        "title": "实用 AI 接入与工作流",
        "subtitle": "不堆概念，只接能省时间的 AI 环节",
        "description": "把大模型稳妥接入你现有的业务资料与流程中：文档问答、需求归类、草稿生成、结构化提取，可控可回溯。",
        "examples": ["企业内部知识库问答助手", "合同/表单自动提取字段", "客服消息初筛与草稿建议"],
        "typical_days": "1–3 周",
    },
]

DEFAULT_WORKFLOW: list[dict[str, Any]] = [
    {
        "step": "01",
        "title": "20 分钟需求对谈",
        "description": "先搞清楚谁在用、现在怎么做的、卡在哪里。如果现成工具就能解决，我会直接告诉你。",
        "duration": "当天",
    },
    {
        "step": "02",
        "title": "可点击原型与边界确认",
        "description": "整理简明功能清单与页面原型，把「做什么 / 暂不做什么」写清楚，避免后期扯皮。",
        "duration": "1–3 天",
    },
    {
        "step": "03",
        "title": "明码报价与里程碑",
        "description": "按模块拆解工期与费用，支持分阶段付款（启动 / 演示验收 / 上线交付），心里有底。",
        "duration": "确认后",
    },
    {
        "step": "04",
        "title": "AI 协同开发与阶段演示",
        "description": "借助 AI 加速编码与测试，每 2–3 天同步一次可访问的测试环境，边看边调不偏航。",
        "duration": "按周期",
    },
    {
        "step": "05",
        "title": "源码交付与私有部署",
        "description": "提供完整源码、Docker 一键部署脚本与简明运维文档，部署在你自己的服务器或本地。",
        "duration": "交付日",
    },
]

DEFAULT_PRICING: list[dict[str, Any]] = [
    {
        "id": "starter",
        "name": "轻量工具 / 脚本",
        "price": "¥1,500 – ¥5,000",
        "duration": "3–7 天交付",
        "highlight": False,
        "summary": "解决一个具体、高频、让人头疼的小问题。",
        "features": [
            "自动化脚本 / 报表清洗工具 / 简易单页站",
            "1 对 1 需求梳理与极简操作说明",
            "完整源码交付，支持本地或服务器运行",
            "上线后 14 天免费 Bug 修复",
        ],
    },
    {
        "id": "standard",
        "name": "标准业务系统 / 网站",
        "price": "¥5,000 – ¥18,000",
        "duration": "1–3 周交付",
        "highlight": True,
        "summary": "最适合小团队与个人工作室的实用全栈方案。",
        "features": [
            "前后端完整 Web 应用 + 数据库持久化",
            "登录权限管理、查询筛选、CSV 导出",
            "Docker + HTTPS 一键部署脚本与运维文档",
            "上线后 30 天免费 Bug 修复与使用答疑",
        ],
    },
    {
        "id": "custom",
        "name": "深度定制 / AI 工作流",
        "price": "¥18,000+",
        "duration": "2–5 周交付",
        "highlight": False,
        "summary": "涉及多角色协作、第三方 API 对接或 AI 能力集成。",
        "features": [
            "分阶段原型确认与独立测试环境演示",
            "对接微信/邮件/Webhook/大模型/现有数据库",
            "私有化容器部署、备份与迁移脚本全套交付",
            "可按需签署长期低频维护与迭代协议",
        ],
    },
]

DEFAULT_FAQS: list[dict[str, Any]] = [
    {
        "q": "为什么选择「个人 + AI 开发」而不是外包公司？",
        "a": "小项目找大公司，预算往往花在销售、项目经理和层层沟通损耗上。直接和我沟通，业务理解不失真；结合 AI 工程加速，我能用接近 1/3 的时间完成原本需要几周的基础编码，把精力留给真正的业务逻辑和细节打磨。",
    },
    {
        "q": "开发完成后，源码和服务器权限归谁？",
        "a": "全部归你。交付时提供完整 Git 仓库源码、Dockerfile、一键部署/备份脚本以及使用手册。系统默认部署在你指定的云服务器（如 Oracle Cloud、阿里云、腾讯云）或内网电脑上，不绑定任何黑盒平台。",
    },
    {
        "q": "我还只有一个模糊想法，能先提交需求吗？",
        "a": "完全可以。需求表单本来就是帮你梳理思路的。你只需写下目前遇到的麻烦和希望达到的结果，我会先做评估，再和你沟通最省钱、最稳妥的 MVP（最小可用版本）方案。",
    },
    {
        "q": "付款方式和进度怎么保障？",
        "a": "一般按里程碑分期：确认原型与清单后付 30% 启动，可交互测试版验收后付 40%，正式部署并交付源码后付尾款 30%。每一阶段都能看到真实可运行的结果。",
    },
    {
        "q": "我的业务数据安全吗？会不会外泄？",
        "a": "项目数据默认独立部署在你的私有环境；如需接入大模型 API，可选择企业接口或仅传输脱敏摘要字段。需要的话也可以在启动前签署简单明了的保密约定。",
    },
    {
        "q": "上线后需要小改动或遇到问题怎么办？",
        "a": "每个项目都包含 14–30 天免费 Bug 修复期。后续如果有小功能迭代或服务器迁移，既可以按单次工时灵活结算，也可以签轻量的季度维护支持。",
    },
]

DEFAULT_CASES: list[dict[str, Any]] = [
    {
        "title": "耗材与业务报表自动核对工具",
        "category": "效率工具",
        "client_type": "区域医疗设备服务团队",
        "delivery_days": "5 天",
        "problem": "每周需要人工导出多套系统 Excel 表，交叉核对耗材数量与计费异常，单次耗时近 4 小时且易漏看。",
        "solution": "编写本地可运行的清洗核对工具，支持拖拽导入多格式表格、自动对齐主键并标红差异项，一键导出复核报告。",
        "outcome": "每周对账时间从 4 小时压缩到 5 分钟以内，异常单据零遗漏。",
        "tags": ["Python", "Excel", "自动化"],
        "sort_order": 1,
        "is_published": 1,
    },
    {
        "title": "小微外贸报价与订单跟进台账",
        "category": "业务系统",
        "client_type": "6 人外贸团队",
        "delivery_days": "12 天",
        "problem": "客户询价、报价单版本和发货进度散落在微信和个人表格里，老板很难一眼看清卡单环节。",
        "solution": "搭建轻量私有 Web 台账，打通询价→报价→打样→发货→回款全状态流转，附带到期提醒与一键导出。",
        "outcome": "全员共用同一套真实进度，新同事 10 分钟上手，月度回款核对一次通过。",
        "tags": ["FastAPI", "React", "Docker"],
        "sort_order": 2,
        "is_published": 1,
    },
    {
        "title": "独立顾问预约与需求进度查询站",
        "category": "官网与表单",
        "client_type": "个人咨询工作室",
        "delivery_days": "7 天",
        "problem": "咨询客户每次都需反复私聊发资料、问排期，重要需求经常被刷屏淹没。",
        "solution": "上线极简品牌站 + 分步需求向导 + 专属查询码页，提交后自动归档到后台，客户可随时查看回复与状态。",
        "outcome": "有效咨询占比提升，前期无效沟通减少一半以上。",
        "tags": ["React", "SQLite", "HTTPS"],
        "sort_order": 3,
        "is_published": 1,
    },
    {
        "title": "内部文档问答与工单初筛助手",
        "category": "AI 工作流",
        "client_type": "小型 SaaS 运营团队",
        "delivery_days": "10 天",
        "problem": "客服每天重复回答几十个常见操作问题，老员工需要花大量时间帮新人翻历史记录。",
        "solution": "基于现有帮助文档构建可控检索问答助手，自动给出带出处引用的回复草稿，并按问题类型标记工单优先级。",
        "outcome": "高频重复咨询回复速度提升 3 倍，回答口径更统一。",
        "tags": ["LLM API", "知识库", "工作流"],
        "sort_order": 4,
        "is_published": 1,
    },
]


def connect_db(settings: Settings) -> sqlite3.Connection:
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(settings.db_path), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn


@contextmanager
def get_db(settings: Settings) -> Iterator[sqlite3.Connection]:
    conn = connect_db(settings)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(settings: Settings) -> None:
    with get_db(settings) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS admin_users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS site_settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS case_studies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                client_type TEXT NOT NULL,
                delivery_days TEXT NOT NULL,
                problem TEXT NOT NULL,
                solution TEXT NOT NULL,
                outcome TEXT NOT NULL,
                tags_json TEXT NOT NULL DEFAULT '[]',
                sort_order INTEGER NOT NULL DEFAULT 0,
                is_published INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS inquiries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tracking_code TEXT UNIQUE NOT NULL,
                project_type TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                target_users TEXT NOT NULL DEFAULT '',
                budget_range TEXT NOT NULL,
                timeline TEXT NOT NULL,
                contact_name TEXT NOT NULL,
                contact_method TEXT NOT NULL,
                contact_value TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'new',
                internal_notes TEXT NOT NULL DEFAULT '',
                attachment_name TEXT,
                attachment_stored TEXT,
                attachment_size INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_inquiries_status ON inquiries(status);
            CREATE INDEX IF NOT EXISTS idx_inquiries_created_at ON inquiries(created_at DESC);

            CREATE TABLE IF NOT EXISTS inquiry_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                inquiry_id INTEGER NOT NULL,
                sender_role TEXT NOT NULL,
                content TEXT NOT NULL,
                is_public INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                FOREIGN KEY (inquiry_id) REFERENCES inquiries(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_inquiry_messages_inquiry_id ON inquiry_messages(inquiry_id, id);
            """
        )

        now = utc_now_iso()

        # Seed admin user if none exists
        admin_count = conn.execute("SELECT COUNT(*) FROM admin_users").fetchone()[0]
        if admin_count == 0:
            conn.execute(
                "INSERT INTO admin_users (username, password_hash, updated_at) VALUES (?, ?, ?)",
                (settings.admin_username, hash_password(settings.admin_password), now),
            )

        # Seed site settings if missing
        defaults = {
            "profile": DEFAULT_PROFILE,
            "services": DEFAULT_SERVICES,
            "workflow": DEFAULT_WORKFLOW,
            "pricing": DEFAULT_PRICING,
            "faqs": DEFAULT_FAQS,
        }
        for key, value in defaults.items():
            exists = conn.execute("SELECT 1 FROM site_settings WHERE key = ?", (key,)).fetchone()
            if not exists:
                conn.execute(
                    "INSERT INTO site_settings (key, value_json, updated_at) VALUES (?, ?, ?)",
                    (key, json.dumps(value, ensure_ascii=False), now),
                )

        # Seed sample case studies only when table is empty
        case_count = conn.execute("SELECT COUNT(*) FROM case_studies").fetchone()[0]
        if case_count == 0:
            for item in DEFAULT_CASES:
                conn.execute(
                    """
                    INSERT INTO case_studies
                        (title, category, client_type, delivery_days, problem, solution, outcome,
                         tags_json, sort_order, is_published, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item["title"],
                        item["category"],
                        item["client_type"],
                        item["delivery_days"],
                        item["problem"],
                        item["solution"],
                        item["outcome"],
                        json.dumps(item["tags"], ensure_ascii=False),
                        item["sort_order"],
                        item["is_published"],
                        now,
                        now,
                    ),
                )
