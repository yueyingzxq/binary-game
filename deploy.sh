#!/usr/bin/env bash
# ==============================================================================
# NowCraft (聚焦当下 · 做有用的软件) — Oracle Cloud / Linux 一键部署与运维脚本
#
# 支持 3 种部署模式（均支持自定义域名、自定义端口与自定义 BASE_PATH 路径）：
#   1) caddy  — 独立域名自动申请/续期 Let's Encrypt HTTPS [推荐]
#   2) ssl    — 自定义 HTTPS 端口 (如 8443) + 智能匹配复用或自动申请新域名 SSL 证书
#   3) proxy  — 仅启动后端容器，挂接服务器现有 Caddy/Nginx 443 反向代理
#
# 常用命令：
#   ./deploy.sh                  启动服务（首次无 .env 时自动进入交互式向导）
#   ./deploy.sh init             重新运行交互式配置向导
#   ./deploy.sh cert             智能匹配复用或为当前域名重新申请/更换 SSL 证书
#   ./deploy.sh render           仅根据 .env 重新生成 Caddyfile / Nginx 配置
#   ./deploy.sh up               构建并启动当前 DEPLOY_MODE 对应容器
#   ./deploy.sh update           git pull --ff-only + 重新生成配置 + 重建重启
#   ./deploy.sh ps|status        查看容器状态与健康检查
#   ./deploy.sh logs [service]   实时查看日志 (默认全部)
#   ./deploy.sh restart          重启容器
#   ./deploy.sh down|stop        停止并移除容器（数据保留在 ./data）
#   ./deploy.sh backup [文件]    在线安全热备 SQLite 数据库 + 上传附件
#   ./deploy.sh restore <文件>   从备份包恢复数据库与上传附件
#   ./deploy.sh export [文件]    整站迁移导出 (.env + 数据库 + 上传附件)
#   ./deploy.sh import <文件>    新服务器迁移导入并一键拉起
#   ./deploy.sh reset-admin <用户名> <新密码>   紧急重置管理员账号密码
#   ./deploy.sh doctor           环境诊断 + Oracle Cloud 防火墙/安全列表检查
# ==============================================================================

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

APP_DIR="$(pwd)"
APP_CONTAINER="nowcraft-app"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

info()  { echo -e "${BLUE}[*]${NC} $*"; }
ok()    { echo -e "${GREEN}[✓]${NC} $*"; }
warn()  { echo -e "${YELLOW}[!]${NC} $*"; }
err()   { echo -e "${RED}[✗]${NC} $*" >&2; }

# 自动兼容 docker compose (v2) 与 docker-compose (v1)
detect_compose() {
    if docker compose version >/dev/null 2>&1; then
        DC="docker compose"
    elif command -v docker-compose >/dev/null 2>&1; then
        DC="docker-compose"
    else
        DC=""
    fi
}

ensure_docker() {
    if ! command -v docker >/dev/null 2>&1; then
        err "未检测到 Docker。"
        echo -e "请先安装 Docker（Ubuntu/Debian/Oracle Linux 通用）:"
        echo -e "  ${CYAN}curl -fsSL https://get.docker.com | sh && sudo systemctl enable --now docker${NC}"
        exit 1
    fi
    detect_compose
    if [ -z "$DC" ]; then
        err "未检测到 docker compose 插件，请安装 docker-compose-plugin 后重试。"
        exit 1
    fi
}

# 读取 .env 中的某个键值（避免 source 时特殊字符报错）
env_get() {
    local key="$1"
    local default_val="${2:-}"
    if [ ! -f "$APP_DIR/.env" ]; then
        echo "$default_val"
        return
    fi
    local line
    line=$(grep -E "^${key}=" "$APP_DIR/.env" | tail -n 1 || true)
    if [ -z "$line" ]; then
        echo "$default_val"
        return
    fi
    local val="${line#*=}"
    val="${val%\"}"
    val="${val#\"}"
    val="${val%\'}"
    val="${val#\'}"
    if [ -z "$val" ]; then
        echo "$default_val"
    else
        echo "$val"
    fi
}

# 更新或追加 .env 中的某个键值
env_set() {
    local key="$1"
    local val="$2"
    if [ ! -f "$APP_DIR/.env" ]; then
        echo "${key}=${val}" > "$APP_DIR/.env"
        return
    fi
    if grep -qE "^${key}=" "$APP_DIR/.env"; then
        if command -v python3 >/dev/null 2>&1; then
            python3 - "$APP_DIR/.env" "$key" "$val" <<'PYEOF'
import sys
path, key, val = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(path, "r", encoding="utf-8").read().splitlines()
out = []
replaced = False
for line in lines:
    if line.startswith(f"{key}="):
        out.append(f"{key}={val}")
        replaced = True
    else:
        out.append(line)
if not replaced:
    out.append(f"{key}={val}")
open(path, "w", encoding="utf-8", newline="\n").write("\n".join(out) + "\n")
PYEOF
        else
            local escaped
            escaped=$(printf '%s\n' "$val" | sed 's/[&/\]/\\&/g')
            sed -i "s|^${key}=.*|${key}=${escaped}|" "$APP_DIR/.env"
        fi
    else
        echo "${key}=${val}" >> "$APP_DIR/.env"
    fi
}

normalize_base_path() {
    local raw="${1:-}"
    raw="$(echo "$raw" | xargs)"
    if [ -z "$raw" ] || [ "$raw" = "/" ]; then
        echo ""
        return
    fi
    [[ "$raw" != /* ]] && raw="/$raw"
    raw="${raw%/}"
    while [[ "$raw" == *"//"* ]]; do
        raw="${raw//\/\///}"
    done
    [ "$raw" = "/" ] && echo "" || echo "$raw"
}

gen_secret() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 20
    else
        head -c 32 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 32
    fi
}

gen_password() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -base64 16 | tr -dc 'a-zA-Z0-9' | head -c 14
    else
        head -c 24 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 14
    fi
}

is_port_in_use() {
    local port="$1"
    if command -v ss >/dev/null 2>&1; then
        ss -tuln 2>/dev/null | grep -qE "[:.]${port}[[:space:]]" && return 0
    elif command -v netstat >/dev/null 2>&1; then
        netstat -tuln 2>/dev/null | grep -qE "[:.]${port}[[:space:]]" && return 0
    fi
    return 1
}

# 提取证书内所有 DNS SAN（小写逗号分隔；若无 SAN 则回退到 CN / 文件名）
extract_cert_sans() {
    local cert="$1"
    local fallback="${2:-}"
    local sans=""
    if command -v openssl >/dev/null 2>&1; then
        sans=$(openssl x509 -in "$cert" -noout -ext subjectAltName 2>/dev/null \
            | grep -oE 'DNS:[^,[:space:]]+' \
            | sed 's/^DNS://I' \
            | tr '[:upper:]' '[:lower:]' \
            | paste -sd ',' - || true)
        if [ -z "$sans" ]; then
            sans=$(openssl x509 -in "$cert" -noout -subject 2>/dev/null \
                | sed -n 's/.*CN[[:space:]]*=[[:space:]]*\([^,/]*\).*/\1/p' \
                | head -n 1 \
                | tr '[:upper:]' '[:lower:]' \
                | xargs || true)
        fi
    fi
    if [ -z "$sans" ] && [ -n "$fallback" ]; then
        sans=$(echo "$fallback" | tr '[:upper:]' '[:lower:]')
    fi
    echo "$sans"
}

# 判断目标域名是否被证书 SAN 列表覆盖（支持精确匹配和单级通配符 *.example.com）
cert_matches_domain() {
    local domain
    domain=$(echo "$1" | tr '[:upper:]' '[:lower:]' | xargs)
    local sans_csv="$2"
    [ -z "$domain" ] || [ -z "$sans_csv" ] && return 1

    local IFS=','
    local entry
    for entry in $sans_csv; do
        entry=$(echo "$entry" | tr '[:upper:]' '[:lower:]' | xargs)
        [ -z "$entry" ] && continue
        if [ "$entry" = "$domain" ]; then
            return 0
        fi
        # 单级通配符匹配：*.yyflyinthesky.com 可匹配 neo.yyflyinthesky.com，不匹配 a.b.yyflyinthesky.com 或 yyflyinthesky.com
        if [[ "$entry" == \*.* ]]; then
            local suffix="${entry#\*.}"
            if [[ "$domain" == *."$suffix" ]]; then
                local prefix="${domain%."$suffix"}"
                if [ -n "$prefix" ] && [[ "$prefix" != *.* ]]; then
                    return 0
                fi
            fi
        fi
    done
    return 1
}

_append_detected_cert() {
    local cert="$1"
    local key="$2"
    local label_fallback="$3"
    local seen_cert
    for seen_cert in "${DETECTED_CERTS[@]+"${DETECTED_CERTS[@]}"}"; do
        [ "$seen_cert" = "$cert" ] && return 0
    done
    local sans primary
    sans=$(extract_cert_sans "$cert" "$label_fallback")
    primary="${sans%%,*}"
    [ -z "$primary" ] && primary="$label_fallback"
    DETECTED_CERTS+=("$cert")
    DETECTED_KEYS+=("$key")
    DETECTED_DOMAINS+=("$primary")
    DETECTED_SANS+=("$sans")
}

# 自动扫描服务器已有 SSL 证书（过滤内部 local CA 根/中间证书并按优先级去重）
auto_detect_certificates() {
    DETECTED_CERTS=()
    DETECTED_KEYS=()
    DETECTED_DOMAINS=()
    DETECTED_SANS=()

    # 1. 本项目已管理的 ./certs/<domain>/
    if [ -d "$APP_DIR/certs" ]; then
        for cert in "$APP_DIR/certs"/*/fullchain.pem; do
            [ -f "$cert" ] || continue
            local dir key
            dir=$(dirname "$cert")
            key="$dir/privkey.pem"
            [ -f "$key" ] && _append_detected_cert "$cert" "$key" "$(basename "$dir")"
        done
    fi

    # 2. Let's Encrypt / Certbot
    if [ -d "/etc/letsencrypt/live" ]; then
        for cert in /etc/letsencrypt/live/*/fullchain.pem; do
            [ -f "$cert" ] || continue
            local dir key
            dir=$(dirname "$cert")
            key="$dir/privkey.pem"
            [ -f "$key" ] && _append_detected_cert "$cert" "$key" "$(basename "$dir")"
        done
    fi

    # 3. acme.sh（同一目录优先使用 fullchain.cer，避免与裸 .cer 重复）
    if [ -d "$HOME/.acme.sh" ]; then
        for dir in "$HOME/.acme.sh"/*; do
            [ -d "$dir" ] || continue
            local dname key cert=""
            dname=$(basename "$dir")
            [[ "$dname" == "ca" || "$dname" == "http.header" ]] && continue
            key=$(find "$dir" -maxdepth 1 -name "*.key" 2>/dev/null | head -n 1 || true)
            [ -z "$key" ] || [ ! -f "$key" ] && continue
            if [ -f "$dir/fullchain.cer" ]; then
                cert="$dir/fullchain.cer"
            else
                cert=$(find "$dir" -maxdepth 1 -name "*.cer" ! -name "ca.cer" 2>/dev/null | head -n 1 || true)
            fi
            [ -n "$cert" ] && [ -f "$cert" ] && _append_detected_cert "$cert" "$key" "${dname%_ecc}"
        done
    fi

    # 4. Docker 命名卷（跳过 Caddy 内部 pki/authorities 的 root.crt / intermediate.crt）
    if [ -d "/var/lib/docker/volumes" ]; then
        while IFS= read -r cert; do
            case "$cert" in
                */pki/authorities/*|*/root.crt|*/intermediate.crt) continue ;;
            esac
            local dir key
            dir=$(dirname "$cert")
            key=$(find "$dir" -maxdepth 1 -name "*.key" 2>/dev/null | head -n 1 || true)
            [ -n "$key" ] && [ -f "$key" ] && _append_detected_cert "$cert" "$key" "$(basename "$cert" .crt)"
        done < <(find /var/lib/docker/volumes -type f \( -name "*.crt" -o -name "fullchain.pem" \) 2>/dev/null || true)
    fi

    # 5. 本机 Caddy 证书目录
    for caddy_dir in /var/lib/caddy/.local/share/caddy/certificates "$HOME/.local/share/caddy/certificates"; do
        if [ -d "$caddy_dir" ]; then
            while IFS= read -r cert; do
                case "$cert" in
                    */pki/authorities/*|*/root.crt|*/intermediate.crt) continue ;;
                esac
                local dir key
                dir=$(dirname "$cert")
                key=$(find "$dir" -maxdepth 1 -name "*.key" 2>/dev/null | head -n 1 || true)
                [ -n "$key" ] && [ -f "$key" ] && _append_detected_cert "$cert" "$key" "$(basename "$cert" .crt)"
            done < <(find "$caddy_dir" -type f -name "*.crt" 2>/dev/null || true)
        fi
    done
}

# 确保安装 acme.sh 并默认使用 Let's Encrypt
ensure_acme_sh() {
    local domain="${1:-example.com}"
    if [ -x "$HOME/.acme.sh/acme.sh" ]; then
        ACME_SH="$HOME/.acme.sh/acme.sh"
        return 0
    fi
    if command -v acme.sh >/dev/null 2>&1; then
        ACME_SH="$(command -v acme.sh)"
        return 0
    fi
    if ! command -v curl >/dev/null 2>&1; then
        err "未检测到 curl，无法自动安装 acme.sh。"
        return 1
    fi
    read -r -p "请输入证书通知邮箱 (默认: admin@${domain}): " acme_email
    acme_email="${acme_email:-admin@${domain}}"
    info "正在安装 acme.sh..."
    if ! curl -fsSL https://get.acme.sh | sh -s "email=${acme_email}"; then
        err "acme.sh 安装失败。"
        return 1
    fi
    ACME_SH="$HOME/.acme.sh/acme.sh"
    "$ACME_SH" --set-default-ca --server letsencrypt >/dev/null 2>&1 || true
    ok "acme.sh 安装完成！"
}

# 使用 acme.sh 为新域名申请 Let's Encrypt 证书并安装到 ./certs/<domain>/
issue_new_certificate() {
    local domain="$1"
    ensure_acme_sh "$domain" || return 1

    local port80_busy=0
    if is_port_in_use 80; then
        port80_busy=1
    fi

    echo ""
    echo -e "${CYAN}请选择为 ${BOLD}${domain}${NC}${CYAN} 申请 SSL 证书的验证方式：${NC}"
    if [ "$port80_busy" -eq 1 ]; then
        warn "检测到 80 端口已被占用，推荐使用 DNS-01 验证（无需停掉现有服务）。"
        echo -e "  ${BOLD}1)${NC} DNS-01 API 自动验证（Cloudflare / 阿里云 / 腾讯云 DNSPod，支持自动续期） ${GREEN}[推荐]${NC}"
        echo -e "  ${BOLD}2)${NC} DNS-01 手动添加 TXT 记录验证（通用，无需 API Token）"
        echo -e "  ${BOLD}3)${NC} HTTP-01 Standalone 独立验证（需先临时释放 80 端口）"
        read -r -p "请选择 [1-3] (默认: 1): " acme_method
        acme_method="${acme_method:-1}"
    else
        echo -e "  ${BOLD}1)${NC} HTTP-01 Standalone 独立验证（80 端口空闲，最简单，支持自动续期） ${GREEN}[推荐]${NC}"
        echo -e "  ${BOLD}2)${NC} DNS-01 API 自动验证（Cloudflare / 阿里云 / 腾讯云 DNSPod，支持自动续期）"
        echo -e "  ${BOLD}3)${NC} DNS-01 手动添加 TXT 记录验证（通用，无需 API Token）"
        read -r -p "请选择 [1-3] (默认: 1): " acme_method_free
        acme_method_free="${acme_method_free:-1}"
        case "$acme_method_free" in
            1) acme_method="3" ;;
            2) acme_method="1" ;;
            *) acme_method="2" ;;
        esac
    fi

    case "$acme_method" in
        1)
            echo ""
            echo -e "请选择 DNS 服务商："
            echo -e "  ${BOLD}1)${NC} Cloudflare (dns_cf)"
            echo -e "  ${BOLD}2)${NC} 阿里云 DNS (dns_ali)"
            echo -e "  ${BOLD}3)${NC} 腾讯云 DNSPod (dns_dp)"
            echo -e "  ${BOLD}4)${NC} 其他自定义 acme.sh DNS 插件"
            read -r -p "请选择 [1-4] (默认: 1): " dns_choice
            dns_choice="${dns_choice:-1}"

            local dns_plugin="dns_cf"
            case "$dns_choice" in
                1)
                    dns_plugin="dns_cf"
                    read -r -p "请输入 Cloudflare API Token (需要 Zone.DNS Edit 权限): " cf_token
                    export CF_Token="$cf_token"
                    ;;
                2)
                    dns_plugin="dns_ali"
                    read -r -p "请输入阿里云 Ali_Key: " ali_key
                    read -r -p "请输入阿里云 Ali_Secret: " ali_secret
                    export Ali_Key="$ali_key"
                    export Ali_Secret="$ali_secret"
                    ;;
                3)
                    dns_plugin="dns_dp"
                    read -r -p "请输入腾讯云 DP_Id: " dp_id
                    read -r -p "请输入腾讯云 DP_Key: " dp_key
                    export DP_Id="$dp_id"
                    export DP_Key="$dp_key"
                    ;;
                *)
                    read -r -p "请输入 acme.sh DNS 插件名（如 dns_namecheap / dns_aws）: " dns_plugin
                    warn "请确认已提前在当前 Shell 导出该插件所需的环境变量。"
                    ;;
            esac

            info "正在通过 ${dns_plugin} 申请 ${domain} 证书..."
            "$ACME_SH" --issue --server letsencrypt --dns "$dns_plugin" -d "$domain" --keylength ec-384 || return 1
            ;;
        2)
            info "正在生成 DNS-01 手动验证 TXT 记录..."
            local dns_out
            dns_out=$("$ACME_SH" --issue --server letsencrypt --dns -d "$domain" --keylength ec-384 \
                --yes-I-know-dns-manual-mode-enough-go-ahead-please 2>&1) || true
            echo "$dns_out"
            if echo "$dns_out" | grep -qE "Cert success|Your cert is in"; then
                ok "证书已直接签发成功！"
            elif echo "$dns_out" | grep -qE "TXT value|Add the following TXT record"; then
                echo ""
                warn "请在你的域名 DNS 控制台添加上面提示的 _acme-challenge.${domain} TXT 记录。"
                read -r -p "添加并等待生效（一般 1~2 分钟）后，按回车继续验证..." _
                "$ACME_SH" --renew -d "$domain" --ecc \
                    --yes-I-know-dns-manual-mode-enough-go-ahead-please || return 1
            else
                err "未能生成 TXT 验证记录，请根据上方 acme.sh 输出排查后重试。"
                return 1
            fi
            ;;
        3)
            if [ "$port80_busy" -eq 1 ]; then
                warn "80 端口当前仍被占用，若申请失败请改用 DNS-01 验证或先释放 80 端口。"
            fi
            info "正在通过 HTTP-01 Standalone 申请 ${domain} 证书..."
            "$ACME_SH" --issue --server letsencrypt -d "$domain" --standalone --keylength ec-384 || return 1
            ;;
    esac

    local target_dir="$APP_DIR/certs/${domain}"
    mkdir -p "$target_dir"
    info "正在安装证书到 ${target_dir}..."
    if ! "$ACME_SH" --install-cert -d "$domain" --ecc \
        --fullchain-file "${target_dir}/fullchain.pem" \
        --key-file "${target_dir}/privkey.pem" \
        --reloadcmd "docker restart nowcraft-nginx 2>/dev/null || true"; then
        "$ACME_SH" --install-cert -d "$domain" \
            --fullchain-file "${target_dir}/fullchain.pem" \
            --key-file "${target_dir}/privkey.pem" \
            --reloadcmd "docker restart nowcraft-nginx 2>/dev/null || true" || return 1
    fi

    if [ ! -s "${target_dir}/fullchain.pem" ] || [ ! -s "${target_dir}/privkey.pem" ]; then
        err "证书文件安装异常（文件不存在或为空）。"
        return 1
    fi

    RESOLVED_CERT_DIR="$target_dir"
    RESOLVED_CERT_FILE="fullchain.pem"
    RESOLVED_KEY_FILE="privkey.pem"
    ok "新证书申请并安装完成: ${target_dir}/fullchain.pem"
}

# 手动输入并校验本地证书路径
prompt_manual_certificate() {
    while true; do
        read -r -p "请输入证书文件完整路径 (fullchain.pem/crt): " manual_cert
        read -r -p "请输入私钥文件完整路径 (privkey.pem/key): " manual_key
        if [ -n "$manual_cert" ] && [ -n "$manual_key" ] && [ -s "$manual_cert" ] && [ -s "$manual_key" ]; then
            RESOLVED_CERT_DIR="$(cd "$(dirname "$manual_cert")" && pwd)"
            RESOLVED_CERT_FILE="$(basename "$manual_cert")"
            RESOLVED_KEY_FILE="$(basename "$manual_key")"
            ok "已使用手动证书: ${RESOLVED_CERT_DIR}/${RESOLVED_CERT_FILE}"
            return 0
        fi
        err "证书或私钥路径不存在/为空，请重新输入。"
    done
}

# 智能解析 SSL 证书：域名匹配则直接复用，不匹配则引导自动申请新证书
resolve_ssl_certificate() {
    local domain="$1"
    RESOLVED_CERT_DIR=""
    RESOLVED_CERT_FILE="fullchain.pem"
    RESOLVED_KEY_FILE="privkey.pem"

    info "正在探测服务器已有 SSL 证书并与域名 ${BOLD}${domain}${NC} 比对..."
    auto_detect_certificates

    local matched_indices=()
    local i
    for i in "${!DETECTED_CERTS[@]}"; do
        if cert_matches_domain "$domain" "${DETECTED_SANS[$i]}"; then
            matched_indices+=("$i")
        fi
    done

    local num_matched=${#matched_indices[@]}
    local num_total=${#DETECTED_CERTS[@]}

    if [ "$num_matched" -gt 0 ]; then
        ok "找到 ${num_matched} 份匹配 ${BOLD}${domain}${NC} 的现有证书："
        local k=1 idx
        for idx in "${matched_indices[@]}"; do
            echo -e "  ${BOLD}${k})${NC} 覆盖域名: ${GREEN}${DETECTED_SANS[$idx]}${NC}"
            echo -e "      证书: ${DETECTED_CERTS[$idx]}"
            k=$((k + 1))
        done
        echo -e "  ${BOLD}n)${NC} 不复用，为 ${domain} 重新申请新证书 (acme.sh)"
        echo -e "  ${BOLD}m)${NC} 手动输入证书与私钥路径"
        read -r -p "请选择 [默认 1 直接复用]: " match_choice
        match_choice="${match_choice:-1}"

        if [ "$match_choice" = "n" ] || [ "$match_choice" = "N" ]; then
            issue_new_certificate "$domain" && return 0
            warn "自动申请未完成，切换为手动指定证书。"
            prompt_manual_certificate
            return 0
        elif [ "$match_choice" = "m" ] || [ "$match_choice" = "M" ]; then
            prompt_manual_certificate
            return 0
        elif [ "$match_choice" -ge 1 ] 2>/dev/null && [ "$match_choice" -le "$num_matched" ]; then
            local chosen_idx="${matched_indices[$((match_choice - 1))]}"
            RESOLVED_CERT_DIR="$(cd "$(dirname "${DETECTED_CERTS[$chosen_idx]}")" && pwd)"
            RESOLVED_CERT_FILE="$(basename "${DETECTED_CERTS[$chosen_idx]}")"
            RESOLVED_KEY_FILE="$(basename "${DETECTED_KEYS[$chosen_idx]}")"
            ok "将直接复用匹配证书: ${RESOLVED_CERT_DIR}/${RESOLVED_CERT_FILE}"
            return 0
        else
            local chosen_idx="${matched_indices[0]}"
            RESOLVED_CERT_DIR="$(cd "$(dirname "${DETECTED_CERTS[$chosen_idx]}")" && pwd)"
            RESOLVED_CERT_FILE="$(basename "${DETECTED_CERTS[$chosen_idx]}")"
            RESOLVED_KEY_FILE="$(basename "${DETECTED_KEYS[$chosen_idx]}")"
            ok "将直接复用匹配证书: ${RESOLVED_CERT_DIR}/${RESOLVED_CERT_FILE}"
            return 0
        fi
    else
        if [ "$num_total" -gt 0 ]; then
            warn "未找到匹配 ${BOLD}${domain}${NC} 的证书（服务器上现有证书仅覆盖其他域名）："
            for i in "${!DETECTED_CERTS[@]}"; do
                echo -e "    • ${DETECTED_SANS[$i]}  (${DETECTED_CERTS[$i]})"
            done
        else
            warn "服务器上未探测到任何可用 SSL 证书。"
        fi
        echo ""
        echo -e "请选择处理方式："
        echo -e "  ${BOLD}1)${NC} 为 ${BOLD}${domain}${NC} 自动申请新 SSL 证书 (acme.sh) ${GREEN}[推荐]${NC}"
        echo -e "  ${BOLD}2)${NC} 手动输入证书与私钥完整路径"
        if [ "$num_total" -gt 0 ]; then
            echo -e "  ${BOLD}3)${NC} 强制从以上现有其他域名证书中选择（浏览器会提示域名不匹配）"
        fi
        read -r -p "请输入选项 (默认: 1): " nomatch_choice
        nomatch_choice="${nomatch_choice:-1}"

        case "$nomatch_choice" in
            1)
                if issue_new_certificate "$domain"; then
                    return 0
                fi
                err "证书申请失败。你可以修复 DNS/端口后重试 ./deploy.sh cert，或现在手动指定证书路径："
                prompt_manual_certificate
                ;;
            3)
                if [ "$num_total" -gt 0 ]; then
                    for i in "${!DETECTED_CERTS[@]}"; do
                        echo -e "  ${BOLD}$((i+1)))${NC} ${DETECTED_SANS[$i]}  (${DETECTED_CERTS[$i]})"
                    done
                    read -r -p "请选择证书编号 [1-${num_total}] (默认: 1): " force_idx
                    force_idx="${force_idx:-1}"
                    local idx=$((force_idx - 1))
                    RESOLVED_CERT_DIR="$(cd "$(dirname "${DETECTED_CERTS[$idx]}")" && pwd)"
                    RESOLVED_CERT_FILE="$(basename "${DETECTED_CERTS[$idx]}")"
                    RESOLVED_KEY_FILE="$(basename "${DETECTED_KEYS[$idx]}")"
                    warn "已强制选定证书: ${RESOLVED_CERT_DIR}/${RESOLVED_CERT_FILE}"
                else
                    prompt_manual_certificate
                fi
                ;;
            *)
                prompt_manual_certificate
                ;;
        esac
    fi
}

render_gateway_configs() {
    local mode domain bp http_port https_port cert_file key_file app_port
    mode=$(env_get DEPLOY_MODE caddy)
    domain=$(env_get DOMAIN example.com)
    bp=$(normalize_base_path "$(env_get BASE_PATH '')")
    http_port=$(env_get HTTP_PORT 80)
    https_port=$(env_get HTTPS_PORT 443)
    cert_file=$(env_get SSL_CERT_FILE fullchain.pem)
    key_file=$(env_get SSL_KEY_FILE privkey.pem)
    app_port=$(env_get APP_PORT 8000)

    if [ "$mode" = "caddy" ]; then
        local site_addr="$domain"
        if [ -z "$bp" ]; then
            ROUTE_BLOCK="    reverse_proxy app:8000"
        else
            ROUTE_BLOCK=$(cat <<EOF
    redir ${bp} ${bp}/ 308
    handle ${bp}/* {
        reverse_proxy app:8000
    }
    handle {
        respond "Not Found" 404
    }
EOF
)
        fi
        export __SITE_ADDRESS__="$site_addr"
        export __ROUTE_BLOCK__="$ROUTE_BLOCK"
        python3 - "$APP_DIR/Caddyfile.tmpl" "$APP_DIR/Caddyfile" <<'PYEOF'
import os, sys
tmpl = open(sys.argv[1], "r", encoding="utf-8").read()
out = tmpl.replace("__SITE_ADDRESS__", os.environ["__SITE_ADDRESS__"]).replace("__ROUTE_BLOCK__", os.environ["__ROUTE_BLOCK__"])
open(sys.argv[2], "w", encoding="utf-8", newline="\n").write(out)
PYEOF
        ok "已生成 Caddyfile (域名: ${domain}, 路径: ${bp:-/})"
    elif [ "$mode" = "ssl" ]; then
        if [ -z "$bp" ]; then
            LOCATION_BLOCK=$(cat <<'EOF'
    location / {
        proxy_pass http://app:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 60s;
    }
EOF
)
        else
            LOCATION_BLOCK=$(cat <<EOF
    location = ${bp} {
        return 301 ${bp}/;
    }

    location ${bp}/ {
        proxy_pass http://app:8000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 60s;
    }
EOF
)
        fi
        export __HTTPS_PORT__="$https_port"
        export __DOMAIN_NAME__="$domain"
        export __SSL_CERT_FILE__="$cert_file"
        export __SSL_KEY_FILE__="$key_file"
        export __LOCATION_BLOCK__="$LOCATION_BLOCK"
        python3 - "$APP_DIR/nginx/docker-nginx.conf.tmpl" "$APP_DIR/nginx/docker-nginx.conf" <<'PYEOF'
import os, sys
tmpl = open(sys.argv[1], "r", encoding="utf-8").read()
for k in ("__HTTPS_PORT__", "__DOMAIN_NAME__", "__SSL_CERT_FILE__", "__SSL_KEY_FILE__", "__LOCATION_BLOCK__"):
    tmpl = tmpl.replace(k, os.environ[k])
open(sys.argv[2], "w", encoding="utf-8", newline="\n").write(tmpl)
PYEOF
        ok "已生成 nginx/docker-nginx.conf (端口: ${https_port}, 路径: ${bp:-/})"
    fi
}

print_proxy_snippet() {
    local app_port bp domain
    app_port=$(env_get APP_PORT 8000)
    bp=$(normalize_base_path "$(env_get BASE_PATH '')")
    domain=$(env_get DOMAIN example.com)
    echo ""
    echo -e "${YELLOW}${BOLD}📋 你选择了仅后端模式 (proxy)，请将下面任一配置粘贴到你现有的 443 反代中：${NC}"
    if [ -z "$bp" ]; then
        echo -e "${CYAN}--- Caddyfile 示例 ---${NC}"
        echo "${domain} {"
        echo "    reverse_proxy 127.0.0.1:${app_port}"
        echo "}"
        echo ""
        echo -e "${CYAN}--- Nginx 示例 ---${NC}"
        echo "location / {"
        echo "    proxy_pass http://127.0.0.1:${app_port};"
        echo "    proxy_set_header Host \$host;"
        echo "    proxy_set_header X-Real-IP \$remote_addr;"
        echo "    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;"
        echo "    proxy_set_header X-Forwarded-Proto \$scheme;"
        echo "    client_max_body_size 25m;"
        echo "}"
    else
        echo -e "${CYAN}--- Caddyfile 示例 ---${NC}"
        echo "redir ${bp} ${bp}/ 308"
        echo "handle ${bp}/* {"
        echo "    reverse_proxy 127.0.0.1:${app_port}"
        echo "}"
        echo ""
        echo -e "${CYAN}--- Nginx 示例 ---${NC}"
        echo "location = ${bp} { return 301 ${bp}/; }"
        echo "location ${bp}/ {"
        echo "    proxy_pass http://127.0.0.1:${app_port};"
        echo "    proxy_set_header Host \$host;"
        echo "    proxy_set_header X-Real-IP \$remote_addr;"
        echo "    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;"
        echo "    proxy_set_header X-Forwarded-Proto \$scheme;"
        echo "    client_max_body_size 25m;"
        echo "}"
    fi
    echo ""
}

render_gateway_configs_safe() {
    if command -v python3 >/dev/null 2>&1; then
        render_gateway_configs
    else
        # Fallback pure-bash sed replacement if python3 is not installed on host
        local mode domain bp https_port cert_file key_file
        mode=$(env_get DEPLOY_MODE caddy)
        domain=$(env_get DOMAIN example.com)
        bp=$(normalize_base_path "$(env_get BASE_PATH '')")
        https_port=$(env_get HTTPS_PORT 443)
        cert_file=$(env_get SSL_CERT_FILE fullchain.pem)
        key_file=$(env_get SSL_KEY_FILE privkey.pem)
        if [ "$mode" = "caddy" ]; then
            if [ -z "$bp" ]; then
                cat > "$APP_DIR/Caddyfile" <<EOF
${domain} {
    encode gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "SAMEORIGIN"
        Referrer-Policy "strict-origin-when-cross-origin"
    }
    reverse_proxy app:8000
}
EOF
            else
                cat > "$APP_DIR/Caddyfile" <<EOF
${domain} {
    encode gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "SAMEORIGIN"
        Referrer-Policy "strict-origin-when-cross-origin"
    }
    redir ${bp} ${bp}/ 308
    handle ${bp}/* {
        reverse_proxy app:8000
    }
    handle {
        respond "Not Found" 404
    }
}
EOF
            fi
            ok "已生成 Caddyfile (域名: ${domain}, 路径: ${bp:-/})"
        elif [ "$mode" = "ssl" ]; then
            local loc
            if [ -z "$bp" ]; then
                loc="    location / {
        proxy_pass http://app:8000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }"
            else
                loc="    location = ${bp} { return 301 ${bp}/; }
    location ${bp}/ {
        proxy_pass http://app:8000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }"
            fi
            cat > "$APP_DIR/nginx/docker-nginx.conf" <<EOF
server {
    listen ${https_port} ssl;
    listen [::]:${https_port} ssl;
    http2 on;
    server_name ${domain};
    error_page 497 =301 https://\$http_host\$request_uri;
    ssl_certificate     /etc/nginx/ssl/${cert_file};
    ssl_certificate_key /etc/nginx/ssl/${key_file};
    ssl_protocols       TLSv1.2 TLSv1.3;
    client_max_body_size 25m;
    gzip on;
${loc}
}
EOF
            ok "已生成 nginx/docker-nginx.conf (端口: ${https_port}, 路径: ${bp:-/})"
        fi
    fi
}

interactive_init() {
    echo -e "${CYAN}${BOLD}"
    echo "=========================================================="
    echo "   NowCraft (聚焦当下 · 做有用的软件) 部署配置向导"
    echo "=========================================================="
    echo -e "${NC}"

    if [ -f "$APP_DIR/.env" ]; then
        local bak="$APP_DIR/.env.bak-$(date +%Y%m%d%H%M%S)"
        cp "$APP_DIR/.env" "$bak"
        warn "已备份现有 .env 到 $(basename "$bak")"
    fi

    if is_port_in_use 443; then
        warn "检测到本机 443 端口已被占用（例如已有 Caddy / Nginx / cdn-cf-optimizer）。"
        warn "推荐选择模式 2 (自定义 HTTPS 端口) 或模式 3 (挂接现有反代)。"
        echo ""
    fi

    echo -e "请选择部署网络模式："
    echo -e "  ${BOLD}1)${NC} caddy  — 独立域名自动申请/续期 HTTPS（默认 80/443） ${GREEN}[独立站点推荐]${NC}"
    echo -e "  ${BOLD}2)${NC} ssl    — 自定义 HTTPS 端口（如 8443）· 域名匹配复用证书，否则自动申请新证书"
    echo -e "  ${BOLD}3)${NC} proxy  — 仅启动后端容器，挂接现有 443 反代（支持自定义子路径）"
    read -r -p "请输入选项 [1-3] (默认: 1): " mode_choice
    mode_choice="${mode_choice:-1}"

    local deploy_mode="caddy"
    local domain="example.com"
    local http_port="80"
    local https_port="443"
    local app_bind_host="127.0.0.1"
    local app_port="8000"
    local ssl_certs_dir="/etc/letsencrypt"
    local ssl_cert_file="fullchain.pem"
    local ssl_key_file="privkey.pem"

    case "$mode_choice" in
        2) deploy_mode="ssl" ;;
        3) deploy_mode="proxy" ;;
        *) deploy_mode="caddy" ;;
    esac

    read -r -p "请输入访问域名（不要带 https://，如 studio.yourdomain.com）: " input_domain
    domain="${input_domain:-example.com}"

    read -r -p "请输入自定义访问路径（留空为根路径 /，子路径示例 /studio）: " input_bp
    local base_path
    base_path=$(normalize_base_path "$input_bp")

    read -r -p "请输入后端容器映射端口 (默认: 8000): " input_app_port
    app_port="${input_app_port:-8000}"

    if [ "$deploy_mode" = "caddy" ]; then
        read -r -p "请输入 Caddy HTTP 端口 (默认: 80): " input_http
        http_port="${input_http:-80}"
        read -r -p "请输入 Caddy HTTPS 端口 (默认: 443): " input_https
        https_port="${input_https:-443}"
    elif [ "$deploy_mode" = "ssl" ]; then
        https_port="8443"
        read -r -p "请输入自定义 HTTPS 监听端口 (默认: 8443): " input_https
        https_port="${input_https:-8443}"

        resolve_ssl_certificate "$domain"
        ssl_certs_dir="$RESOLVED_CERT_DIR"
        ssl_cert_file="$RESOLVED_CERT_FILE"
        ssl_key_file="$RESOLVED_KEY_FILE"
    else
        read -r -p "后端监听地址 (同机反代用 127.0.0.1，跨容器/局域网用 0.0.0.0，默认: 127.0.0.1): " input_bind
        app_bind_host="${input_bind:-127.0.0.1}"
    fi

    echo ""
    read -r -p "管理后台用户名 (默认: admin): " input_user
    local admin_user="${input_user:-admin}"
    local default_pass
    default_pass=$(gen_password)
    read -r -p "管理后台密码 (回车自动生成强密码 ${default_pass}): " input_pass
    local admin_pass="${input_pass:-$default_pass}"
    local secret_key
    secret_key=$(gen_secret)

    cat > "$APP_DIR/.env" <<EOF
DEPLOY_MODE=${deploy_mode}
DOMAIN=${domain}
BASE_PATH=${base_path}
HTTP_PORT=${http_port}
HTTPS_PORT=${https_port}
APP_BIND_HOST=${app_bind_host}
APP_PORT=${app_port}
SSL_CERTS_DIR=${ssl_certs_dir}
SSL_CERT_FILE=${ssl_cert_file}
SSL_KEY_FILE=${ssl_key_file}
ADMIN_USERNAME=${admin_user}
ADMIN_PASSWORD=${admin_pass}
SECRET_KEY=${secret_key}
SESSION_TTL_HOURS=168
MAX_UPLOAD_MB=10
COOKIE_SECURE=auto
DATA_DIR=/app/data
LOG_LEVEL=info
EOF
    chmod 600 "$APP_DIR/.env"
    ok "已写入 .env（管理员: ${admin_user} / 密码: ${admin_pass}）"
    warn "请务必妥善保存上述后台密码！"

    render_gateway_configs_safe
}

ensure_env() {
    if [ ! -f "$APP_DIR/.env" ]; then
        interactive_init
    fi
}

compose_profile_args() {
    local mode
    mode=$(env_get DEPLOY_MODE caddy)
    case "$mode" in
        caddy) echo "--profile caddy" ;;
        ssl)   echo "--profile ssl" ;;
        *)     echo "" ;;
    esac
}

print_summary() {
    local mode domain bp https_port app_port url
    mode=$(env_get DEPLOY_MODE caddy)
    domain=$(env_get DOMAIN example.com)
    bp=$(normalize_base_path "$(env_get BASE_PATH '')")
    https_port=$(env_get HTTPS_PORT 443)
    app_port=$(env_get APP_PORT 8000)

    if [ "$mode" = "caddy" ]; then
        if [ "$https_port" = "443" ]; then
            url="https://${domain}${bp}/"
        else
            url="https://${domain}:${https_port}${bp}/"
        fi
    elif [ "$mode" = "ssl" ]; then
        url="https://${domain}:${https_port}${bp}/"
    else
        url="http://127.0.0.1:${app_port}${bp}/"
    fi

    echo ""
    echo -e "${GREEN}${BOLD}==========================================================${NC}"
    echo -e "${GREEN}${BOLD}  NowCraft 已成功启动！${NC}"
    echo -e "${GREEN}${BOLD}==========================================================${NC}"
    echo -e "  🌐 前台首页:   ${CYAN}${BOLD}${url}${NC}"
    echo -e "  🔎 进度查询:   ${CYAN}${url}track${NC}"
    echo -e "  🛠️  管理后台:   ${CYAN}${url}admin${NC}"
    echo -e "  👤 管理员账号: ${YELLOW}$(env_get ADMIN_USERNAME admin)${NC}"
    echo -e "  📂 数据目录:   ${APP_DIR}/data"
    echo ""
    echo -e "  常用运维: ./deploy.sh [ps|logs|update|backup|restore|export|import|doctor]"
    if [ "$mode" = "proxy" ]; then
        print_proxy_snippet
    else
        echo -e "${YELLOW}  ⚠️ Oracle Cloud 提示: 请确认 VCN 安全列表及系统 iptables/ufw 已放行对应端口。${NC}"
    fi
    echo -e "${GREEN}${BOLD}==========================================================${NC}"
}

cmd_up() {
    ensure_docker
    ensure_env
    mkdir -p "$APP_DIR/data/uploads"
    render_gateway_configs_safe
    local p_args
    p_args=$(compose_profile_args)
    info "构建并启动容器 (DEPLOY_MODE=$(env_get DEPLOY_MODE caddy))..."
    # shellcheck disable=SC2086
    $DC $p_args up -d --build
    print_summary
}

cmd_update() {
    ensure_docker
    ensure_env
    if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
        info "拉取 GitHub 最新代码..."
        if ! git pull --ff-only; then
            err "git pull --ff-only 失败，已中止更新。请先检查 git status。"
            exit 1
        fi
    else
        warn "当前目录不是 git 仓库，跳过拉取。"
    fi
    render_gateway_configs_safe
    local p_args
    p_args=$(compose_profile_args)
    info "重建并平滑重启容器..."
    # shellcheck disable=SC2086
    $DC $p_args up -d --build
    ok "已更新至最新版本！"
    $DC $p_args ps
}

cmd_backup() {
    local out="${1:-backups/nowcraft-backup-$(date +%Y%m%d-%H%M%S).tar.gz}"
    mkdir -p "$(dirname "$out")"
    local tmp
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' RETURN

    if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$APP_CONTAINER"; then
        info "正在执行 SQLite 在线热备..."
        docker exec "$APP_CONTAINER" python -c "
import sqlite3, os
src = sqlite3.connect('/app/data/nowcraft.db')
dst = sqlite3.connect('/tmp/nowcraft-backup.db')
with dst:
    src.backup(dst)
dst.close()
src.close()
"
        docker cp "${APP_CONTAINER}:/tmp/nowcraft-backup.db" "$tmp/nowcraft.db"
        docker exec "$APP_CONTAINER" rm -f /tmp/nowcraft-backup.db
    elif [ -f "$APP_DIR/data/nowcraft.db" ]; then
        cp "$APP_DIR/data/nowcraft.db" "$tmp/nowcraft.db"
    else
        err "未找到数据库文件 (./data/nowcraft.db)。"
        exit 1
    fi

    if [ -d "$APP_DIR/data/uploads" ]; then
        cp -r "$APP_DIR/data/uploads" "$tmp/uploads"
    else
        mkdir -p "$tmp/uploads"
    fi

    tar czf "$out" -C "$tmp" nowcraft.db uploads
    ok "备份完成: ${out} ($(du -h "$out" | cut -f1))"
}

cmd_restore() {
    local archive="${1:-}"
    if [ -z "$archive" ] || [ ! -f "$archive" ]; then
        err "用法: ./deploy.sh restore <备份文件.tar.gz>"
        exit 1
    fi
    ensure_docker
    local tmp
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' RETURN
    tar xzf "$archive" -C "$tmp"
    if [ ! -f "$tmp/nowcraft.db" ]; then
        err "备份包中未找到 nowcraft.db"
        exit 1
    fi

    info "停止应用容器以安全替换数据..."
    local p_args
    p_args=$(compose_profile_args)
    # shellcheck disable=SC2086
    $DC $p_args stop app || true

    mkdir -p "$APP_DIR/data"
    rm -f "$APP_DIR/data/nowcraft.db-wal" "$APP_DIR/data/nowcraft.db-shm"
    cp "$tmp/nowcraft.db" "$APP_DIR/data/nowcraft.db"
    rm -rf "$APP_DIR/data/uploads"
    if [ -d "$tmp/uploads" ]; then
        cp -r "$tmp/uploads" "$APP_DIR/data/uploads"
    else
        mkdir -p "$APP_DIR/data/uploads"
    fi

    info "重新启动服务..."
    # shellcheck disable=SC2086
    $DC $p_args up -d
    ok "恢复完成！"
}

cmd_export() {
    ensure_env
    local out="${1:-backups/nowcraft-migrate-$(date +%Y%m%d-%H%M%S).tar.gz}"
    mkdir -p "$(dirname "$out")"
    local tmp
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' RETURN

    if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$APP_CONTAINER"; then
        docker exec "$APP_CONTAINER" python -c "
import sqlite3
src = sqlite3.connect('/app/data/nowcraft.db')
dst = sqlite3.connect('/tmp/nowcraft-export.db')
with dst:
    src.backup(dst)
dst.close()
src.close()
"
        docker cp "${APP_CONTAINER}:/tmp/nowcraft-export.db" "$tmp/nowcraft.db"
        docker exec "$APP_CONTAINER" rm -f /tmp/nowcraft-export.db
    elif [ -f "$APP_DIR/data/nowcraft.db" ]; then
        cp "$APP_DIR/data/nowcraft.db" "$tmp/nowcraft.db"
    fi
    cp "$APP_DIR/.env" "$tmp/.env"
    if [ -d "$APP_DIR/data/uploads" ]; then
        cp -r "$APP_DIR/data/uploads" "$tmp/uploads"
    else
        mkdir -p "$tmp/uploads"
    fi

    tar czf "$out" -C "$tmp" .env nowcraft.db uploads 2>/dev/null || tar czf "$out" -C "$tmp" .env uploads
    ok "迁移包已生成: ${out} ($(du -h "$out" | cut -f1))"
    warn "⚠️ 迁移包内含 .env（密钥与密码），请妥善保管并在迁移后删除！"
    echo -e "  新机导入命令: ${CYAN}./deploy.sh import ${out}${NC}"
}

cmd_import() {
    local archive="${1:-}"
    if [ -z "$archive" ] || [ ! -f "$archive" ]; then
        err "用法: ./deploy.sh import <迁移包.tar.gz>"
        exit 1
    fi
    ensure_docker
    local tmp
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' RETURN
    tar xzf "$archive" -C "$tmp"

    if [ ! -f "$tmp/.env" ]; then
        err "迁移包缺少 .env"
        exit 1
    fi
    if [ -f "$APP_DIR/.env" ]; then
        cp "$APP_DIR/.env" "$APP_DIR/.env.bak-$(date +%s)"
    fi
    cp "$tmp/.env" "$APP_DIR/.env"
    chmod 600 "$APP_DIR/.env"

    mkdir -p "$APP_DIR/data"
    rm -f "$APP_DIR/data/nowcraft.db-wal" "$APP_DIR/data/nowcraft.db-shm"
    [ -f "$tmp/nowcraft.db" ] && cp "$tmp/nowcraft.db" "$APP_DIR/data/nowcraft.db"
    rm -rf "$APP_DIR/data/uploads"
    if [ -d "$tmp/uploads" ]; then
        cp -r "$tmp/uploads" "$APP_DIR/data/uploads"
    else
        mkdir -p "$APP_DIR/data/uploads"
    fi

    cmd_up
    ok "跨机迁移完成！"
}

cmd_cert() {
    ensure_env
    local domain
    domain=$(env_get DOMAIN "")
    if [ -z "$domain" ] || [ "$domain" = "example.com" ]; then
        read -r -p "请输入要匹配/申请证书的域名: " domain
        env_set DOMAIN "$domain"
    fi
    resolve_ssl_certificate "$domain"
    env_set SSL_CERTS_DIR "$RESOLVED_CERT_DIR"
    env_set SSL_CERT_FILE "$RESOLVED_CERT_FILE"
    env_set SSL_KEY_FILE "$RESOLVED_KEY_FILE"
    render_gateway_configs_safe
    if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "nowcraft-nginx"; then
        info "检测到 nowcraft-nginx 正在运行，正在重建挂载新证书..."
        detect_compose
        $DC --profile ssl up -d --force-recreate nginx-ssl
    fi
    ok "SSL 证书配置已更新！"
}

cmd_reset_admin() {
    local user="${1:-}"
    local pass="${2:-}"
    if [ -z "$user" ] || [ -z "$pass" ]; then
        err "用法: ./deploy.sh reset-admin <用户名> <新密码>"
        exit 1
    fi
    ensure_docker
    docker exec -it "$APP_CONTAINER" python -m backend.reset_admin "$user" "$pass"
}

cmd_doctor() {
    echo -e "${CYAN}${BOLD}=== NowCraft 部署环境诊断 ===${NC}"
    if command -v docker >/dev/null 2>&1; then
        ok "Docker: $(docker --version)"
    else
        err "Docker: 未安装"
    fi
    detect_compose
    if [ -n "$DC" ]; then
        ok "Compose: $($DC version 2>/dev/null | head -n 1)"
    else
        err "Compose: 未安装"
    fi
    echo -e "磁盘空间: $(df -h "$APP_DIR" | awk 'NR==2{print $4 " 可用 / 总计 " $2 " (" $5 ")"}')"
    if [ -f "$APP_DIR/.env" ]; then
        ok ".env 存在 (DEPLOY_MODE=$(env_get DEPLOY_MODE), DOMAIN=$(env_get DOMAIN), BASE_PATH=$(env_get BASE_PATH /), APP_PORT=$(env_get APP_PORT), HTTPS_PORT=$(env_get HTTPS_PORT))"
    else
        warn ".env 尚未创建，请运行 ./deploy.sh init"
    fi

    local app_port
    app_port=$(env_get APP_PORT 8000)
    if curl -fsS "http://127.0.0.1:${app_port}/api/health" >/dev/null 2>&1; then
        ok "本地健康检查通过: http://127.0.0.1:${app_port}/api/health"
    else
        warn "本地健康检查暂未响应: http://127.0.0.1:${app_port}/api/health"
    fi

    echo ""
    echo -e "${YELLOW}Oracle Cloud 放行端口检查清单：${NC}"
    echo "  1. 控制台 → Networking → VCN → Subnet → Security Lists → Ingress Rules 放行 TCP 80/443 (或你的自定义 HTTPS_PORT)"
    echo "  2. Ubuntu 镜像默认自带严格 iptables，可执行："
    echo "     sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT"
    echo "     sudo netfilter-persistent save"
    echo "  3. 详细说明见 docs/部署文档.md"
}

CMD="${1:-up}"
case "$CMD" in
    init)        interactive_init ;;
    cert)        cmd_cert ;;
    render)      ensure_env; render_gateway_configs_safe ;;
    up)          cmd_up ;;
    update)      cmd_update ;;
    ps|status)   ensure_docker; $DC $(compose_profile_args) ps ;;
    logs)        ensure_docker; shift || true; $DC $(compose_profile_args) logs -f "$@" ;;
    restart)     ensure_docker; $DC $(compose_profile_args) restart; ok "已重启" ;;
    down|stop)   ensure_docker; $DC $(compose_profile_args) down; ok "已停止（./data 数据已保留）" ;;
    backup)      shift || true; cmd_backup "${1:-}" ;;
    restore)     shift || true; cmd_restore "${1:-}" ;;
    export)      shift || true; cmd_export "${1:-}" ;;
    import)      shift || true; cmd_import "${1:-}" ;;
    reset-admin) shift || true; cmd_reset_admin "${1:-}" "${2:-}" ;;
    doctor)      cmd_doctor ;;
    *)
        echo "未知命令: $CMD"
        echo "用法: ./deploy.sh [init|cert|render|up|update|ps|logs|restart|down|backup|restore|export|import|reset-admin|doctor]"
        exit 1
        ;;
esac
