# NowCraft — 聚焦当下，做有用的软件

<p align="center">
  <img src="https://img.shields.io/badge/React-18%20%2B%20Vite-2563EB?style=flat-square&logo=react" alt="React 18">
  <img src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?style=flat-square&logo=fastapi" alt="FastAPI">
  <img src="https://img.shields.io/badge/SQLite-WAL%20Mode-0F172A?style=flat-square&logo=sqlite" alt="SQLite">
  <img src="https://img.shields.io/badge/Docker-ARM64%20%2F%20AMD64-2496ED?style=flat-square&logo=docker" alt="Docker">
</p>

**NowCraft** 是面向个人与小微企业的软件定制开发接待站。主张 **「聚焦当下，少宏大叙事，做真正省时间、能落地的软件」**。

结合个人 1 对 1 需求沟通优势与 AI 工程加速能力，它不仅是一个干净专业的品牌展示页，更是一套可直接投入使用的 **需求接待 → 专属查询码跟进 → 轻量 CRM 后台 → 站点内容 CMS** 闭环系统，并针对 **Oracle Cloud（ARM / AMD）** 提供了极简低内存 Docker + HTTPS 一键部署方案。

---

## 核心功能

- **极简亮/暗双主题前台**：默认干净商务浅色，右上角一键切换深色并记住偏好；完整适配桌面与手机端。
- **聚焦实用的内容结构**：服务场景矩阵、5 步透明协作流程、参考预算区间、精选真实案例（支持分类筛选）、常见问题 FAQ。
- **3 步引导式需求提交向导**：选择项目类型与预算 → 描述真实痛点（支持上传 PDF/Word/Excel/图片/ZIP 附件）→ 留下联系方式；内置 Honeypot 反垃圾与接口限流。
- **客户进度查询码 (`/track`)**：提交后自动生成唯一单号（如 `NC-20261223-AB12CD`），客户随时查看评估进度、脱敏联系方式与开发者回复，也可继续补充说明。
- **轻量管理后台 (`/admin`)**：
  - **需求单 CRM**：按状态筛选、搜索、状态流转、内部备注、客户可见/内部双模式回复、附件下载、一键导出 UTF-8 CSV。
  - **站点与联系方式 CMS**：随时修改品牌名称、首屏文案、微信号、邮箱、Telegram、上传/替换微信二维码。
  - **案例 / 价格 / FAQ 管理**：后台直接增删改并控制展示顺序，无需改代码重部署。
  - **账号安全**：PBKDF2-SHA256 密码哈希 + HMAC HttpOnly Cookie 会话，改密后旧会话立即失效。
- **灵活的域名、端口与路径支持**：支持根路径 `/` 或任意子路径（如 `/studio`），兼容 **3 种 HTTPS/反代部署模式**。

---

## 极速一键部署（Oracle Cloud / Linux）

```bash
git clone git@github.com:yueyingzxq/binary-game.git
cd binary-game
chmod +x deploy.sh
./deploy.sh
```

首次运行没有 `.env` 时，`deploy.sh` 会自动进入交互式向导，引导你选择：

1. **`caddy`（推荐 · 独立站点自动 HTTPS）**：填域名和路径，内置 Caddy 2 自动申请并续期 Let's Encrypt 证书。
2. **`ssl`（自定义 HTTPS 端口 + 智能匹配/自动申请证书）**：若 443 已被占用，脚本会自动扫描服务器已有证书（自动过滤 Caddy 内部 CA 根/中间证书并按域名去重）与你输入的域名比对——**覆盖当前域名则直接复用**（含单级通配符 `*.yourdomain.com`），**不匹配则通过 `acme.sh` 自动申请新证书**（支持 DNS-01 API / 手动 TXT / HTTP-01，即使 80 和 443 都被占用也可零停机签发），由 Nginx 容器监听自定义端口（如 `8443`）。
3. **`proxy`（仅后端容器 · 挂接现有 443 反代）**：只启动 `nowcraft-app` 并绑定自定义本地端口（如 `127.0.0.1:8000`），脚本自动打印可直接粘贴进现有 Caddyfile / Nginx 的反代配置段。

> 完整步骤与 Oracle Cloud 防火墙/安全列表避坑说明请查看 [docs/部署文档.md](docs/部署文档.md)。

---

## 常用运维命令

| 命令 | 说明 |
| :--- | :--- |
| `./deploy.sh init` | 重新运行交互式配置向导并生成 `.env` / 网关配置 |
| `./deploy.sh cert` | 智能匹配复用或为当前域名重新申请/更换 SSL 证书 |
| `./deploy.sh up` | 构建并启动当前模式对应容器 |
| `./deploy.sh update` | `git pull --ff-only` + 重建平滑上线 |
| `./deploy.sh ps` / `status` | 查看容器运行状态与健康检查 |
| `./deploy.sh logs [service]` | 实时查看日志 |
| `./deploy.sh restart` / `down` | 重启或停止容器（数据保留在 `./data`） |
| `./deploy.sh backup [文件]` | SQLite 在线安全热备 + 上传附件打包 |
| `./deploy.sh restore <文件>` | 从备份包恢复数据库与附件 |
| `./deploy.sh export [文件]` | 导出完整迁移包（`.env` + 数据库 + 附件） |
| `./deploy.sh import <文件>` | 在新服务器上导入迁移包并一键拉起 |
| `./deploy.sh reset-admin <账号> <密码>` | 忘记密码时紧急重置管理员账号 |
| `./deploy.sh doctor` | 环境、端口、健康检查与 Oracle Cloud 防火墙诊断 |

---

## 环境变量说明 (`.env`)

| 变量 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `DEPLOY_MODE` | 部署模式：`caddy` / `ssl` / `proxy` | `caddy` |
| `DOMAIN` | 访问域名（不带协议头） | `example.com` |
| `BASE_PATH` | 自定义访问路径（根路径留空，子路径如 `/studio`） | *(空)* |
| `HTTP_PORT` / `HTTPS_PORT` | 网关监听端口 | `80` / `443` |
| `APP_BIND_HOST` / `APP_PORT` | 后端应用容器宿主机绑定地址与端口 | `127.0.0.1` / `8000` |
| `SSL_CERTS_DIR` | `ssl` 模式挂载的证书目录 | `/etc/letsencrypt/live/example.com` |
| `SSL_CERT_FILE` / `SSL_KEY_FILE` | 证书与私钥文件名 | `fullchain.pem` / `privkey.pem` |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 首次启动写入数据库的初始管理员账号密码 | `admin` / *(向导生成)* |
| `SECRET_KEY` | Cookie 会话签名密钥（至少 32 位） | *(向导随机生成)* |
| `SESSION_TTL_HOURS` | 后台登录有效期（小时） | `168` |
| `MAX_UPLOAD_MB` | 客户需求附件最大大小（MB） | `10` |
| `COOKIE_SECURE` | `auto`（按 HTTPS 自动判断）/ `true` / `false` | `auto` |

---

## 文档目录

- [docs/部署文档.md](docs/部署文档.md) — Oracle Cloud 从零部署、VCN/iptables 放行、自定义端口与子路径配置详解
- [docs/运维手册.md](docs/运维手册.md) — 日常更新、在线热备恢复、跨机迁移、重置密码与常见故障排查
- [docs/架构与接口文档.md](docs/架构与接口文档.md) — 目录结构、子路径双兼容设计、SQLite 表结构与 REST API 清单
