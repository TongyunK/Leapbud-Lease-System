#!/bin/bash
# Leapbud 租赁系统 — Docker 蓝绿部署脚本
# 用法: ./deploy.sh [blue|green|switch|down-blue|down-green|status|cleanup|help] [blue|green]
#
# blue / green：仅构建并启动对应环境，不拆除对侧、不自动切流量（不改写 nginx 指向）。
# 验证通过后请自行：./switch-nginx-env.sh <blue|green>（或 ./deploy.sh switch …），
# 再 ./deploy.sh down-<对侧> 清理旧环境。

set -e

NETWORK_NAME="leapbud-lease-network"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

check_dependencies() {
    log_info "检查依赖..."
    command -v docker >/dev/null 2>&1 || { log_error "Docker 未安装"; exit 1; }
    if command -v docker-compose >/dev/null 2>&1; then
        COMPOSE_CMD="docker-compose"
    elif docker compose version >/dev/null 2>&1; then
        COMPOSE_CMD="docker compose"
    else
        log_error "Docker Compose 未安装"
        exit 1
    fi
    log_success "依赖检查通过 (使用: $COMPOSE_CMD)"
}

init_env_file() {
    if [ ! -f .env ]; then
        if [ -f env.production ]; then
            log_info "从 env.production 创建 .env ..."
            cp env.production .env
            log_success ".env 已创建，请修改密码与 JWT_SECRET"
        else
            log_warning "未找到 .env 或 env.production"
        fi
    else
        log_info ".env 已存在"
    fi
}

ensure_host_data_paths() {
    # shellcheck disable=SC1091
    [ -f .env ] && set -a && . ./.env && set +a
    local uploads_path="${UPLOADS_HOST_PATH:-/opt/project-deployment/leapbud-lease}"
    local postgres_path="${POSTGRES_HOST_PATH:-/opt/project-deployment/leapbud-lease/postgres}"
    log_info "确保宿主机数据目录存在..."
    if mkdir -p "$uploads_path" "$postgres_path" 2>/dev/null; then
        log_success "上传目录: $uploads_path"
        log_success "数据库目录: $postgres_path"
    else
        log_warning "无法创建目录，请用 sudo mkdir -p 后重试："
        log_warning "  $uploads_path"
        log_warning "  $postgres_path"
    fi
}

create_network() {
    log_info "创建 Docker 网络 $NETWORK_NAME ..."
    docker network create "$NETWORK_NAME" 2>/dev/null || log_warning "网络可能已存在"
}

start_base_services() {
    log_info "启动 PostgreSQL、Adminer ..."
    $COMPOSE_CMD -f docker-compose.base.yml up -d
    log_success "PostgreSQL、Adminer 已启动 — Adminer: http://localhost:3401"
}

# 解析可用 SSL 目录：.env SSL_HOST_PATH → 共用 ACME → 本仓库开发自签名
resolve_ssl_dir() {
    # shellcheck disable=SC1091
    [ -f .env ] && set -a && . ./.env && set +a
    local candidates=(
        "${SSL_HOST_PATH:-}"
        "/home/proj_deploy/Documents/acme-edge/ssl"
        "docker/nginx/ssl"
    )
    local dir
    for dir in "${candidates[@]}"; do
        [ -n "$dir" ] || continue
        if [ -f "$dir/cert.pem" ] && [ -f "$dir/key.pem" ]; then
            echo "$dir"
            return 0
        fi
    done
    echo ""
}

apply_nginx_env_conf() {
    local env="$1"
    local ssl_dir
    ssl_dir="$(resolve_ssl_dir)"
    if [ -n "$ssl_dir" ] && [ -f "docker/nginx/nginx.${env}.https.conf" ]; then
        cp "docker/nginx/nginx.${env}.https.conf" docker/nginx/nginx.conf
        log_info "已应用 ${env} 配置（HTTP + HTTPS；证书目录: $ssl_dir）"
    else
        cp "docker/nginx/nginx.${env}.conf" docker/nginx/nginx.conf
        log_warning "未找到 SSL 证书，使用仅 HTTP 配置（入口 http://服务器:3400）"
    fi
}

deploy_blue() {
    log_info "部署蓝环境（保留绿环境，不切流量）..."
    $COMPOSE_CMD -f docker-compose.base.yml -f docker-compose.blue.yml up -d --build
    log_info "等待服务就绪（约 60 秒）..."
    sleep 60
    log_success "蓝环境部署完成"
    log_warning "流量未切换。验证通过后执行: ./switch-nginx-env.sh blue"
    log_warning "确认无问题后可清理绿环境: ./deploy.sh down-green"
}

deploy_green() {
    log_info "部署绿环境（保留蓝环境，不切流量）..."
    $COMPOSE_CMD -f docker-compose.base.yml -f docker-compose.green.yml up -d --build
    log_info "等待服务就绪（约 60 秒）..."
    sleep 60
    log_success "绿环境部署完成"
    log_warning "流量未切换。验证通过后执行: ./switch-nginx-env.sh green"
    log_warning "确认无问题后可清理蓝环境: ./deploy.sh down-blue"
}

switch_to_blue() {
    if [ ! -f "./switch-nginx-env.sh" ]; then
        log_error "缺少 switch-nginx-env.sh"
        exit 1
    fi
    bash ./switch-nginx-env.sh blue
}

switch_to_green() {
    if [ ! -f "./switch-nginx-env.sh" ]; then
        log_error "缺少 switch-nginx-env.sh"
        exit 1
    fi
    bash ./switch-nginx-env.sh green
}

down_blue() {
    log_info "停止并移除蓝环境容器 ..."
    $COMPOSE_CMD -f docker-compose.blue.yml down
    log_success "蓝环境已停止（数据卷保留）"
}

down_green() {
    log_info "停止并移除绿环境容器 ..."
    $COMPOSE_CMD -f docker-compose.green.yml down
    log_success "绿环境已停止（数据卷保留）"
}

init_ssl_certs() {
    local ssl_dir
    ssl_dir="$(resolve_ssl_dir)"
    if [ -n "$ssl_dir" ]; then
        log_success "SSL 证书已就绪（$ssl_dir）"
        return
    fi
    # 生产应挂载共用 ACME 目录；仅本机开发才生成自签名到 docker/nginx/ssl
    if ! command -v openssl >/dev/null 2>&1; then
        log_warning "未找到证书且本机无 openssl，见 docker/nginx/ssl/README.md / docs/HTTPS-其他项目.md"
        return
    fi
    log_info "未找到共用 ACME 证书，生成开发用自签名到 docker/nginx/ssl ..."
    mkdir -p docker/nginx/ssl
    (cd docker/nginx/ssl && openssl genrsa -out key.pem 2048 && \
        openssl req -new -x509 -key key.pem -out cert.pem -days 365 -subj "/CN=localhost")
    if [ -f docker/nginx/ssl/cert.pem ] && [ -f docker/nginx/ssl/key.pem ]; then
        log_success "自签名证书已生成（开发用；生产请设 SSL_HOST_PATH 指向 acme-edge/ssl）"
    else
        log_warning "证书生成失败，HTTPS 可能不可用"
    fi
}

# 仅确保 Nginx 在跑：已运行则绝不改配置／不切流量；首次启动才写入默认 blue 配置
ensure_nginx() {
    local nginx_name="leapbud-lease-nginx"
    init_ssl_certs
    if docker ps --format '{{.Names}}' | grep -q "^${nginx_name}$"; then
        log_info "Nginx 已在运行，保持当前流量指向（不切换）"
        return
    fi
    log_info "启动 Nginx 入口 (HTTP 3400 / HTTPS 3443) ..."
    if [ ! -f docker/nginx/nginx.conf ]; then
        log_info "尚无 nginx.conf，首次使用蓝环境配置启动（之后请用 switch-nginx-env.sh 切换）"
        apply_nginx_env_conf blue
    else
        log_info "沿用现有 docker/nginx/nginx.conf（不改写流量指向）"
    fi
    $COMPOSE_CMD -f docker-compose.nginx.yml up -d
    log_success "Nginx 已启动 — HTTP: http://localhost:3400  HTTPS: https://localhost:3443"
}

show_status() {
    log_info "系统状态:"
    echo ""; echo "--- PostgreSQL / Adminer ---"
    $COMPOSE_CMD -f docker-compose.base.yml ps
    echo ""; echo "--- 蓝环境 ---"
    $COMPOSE_CMD -f docker-compose.blue.yml ps 2>/dev/null || echo "未运行"
    echo ""; echo "--- 绿环境 ---"
    $COMPOSE_CMD -f docker-compose.green.yml ps 2>/dev/null || echo "未运行"
    echo ""; echo "--- Nginx ---"
    $COMPOSE_CMD -f docker-compose.nginx.yml ps 2>/dev/null || echo "未运行"
}

cleanup() {
    log_warning "停止并清理所有 Leapbud Docker 服务 ..."
    $COMPOSE_CMD -f docker-compose.blue.yml down 2>/dev/null || true
    $COMPOSE_CMD -f docker-compose.green.yml down 2>/dev/null || true
    $COMPOSE_CMD -f docker-compose.nginx.yml down 2>/dev/null || true
    $COMPOSE_CMD -f docker-compose.base.yml down 2>/dev/null || true
    docker network rm "$NETWORK_NAME" 2>/dev/null || true
    log_success "清理完成（数据卷默认保留）"
}

main() {
    case "${1:-help}" in
        blue)
            check_dependencies
            init_env_file
            ensure_host_data_paths
            create_network
            start_base_services
            deploy_blue
            ensure_nginx
            show_status
            ;;
        green)
            check_dependencies
            init_env_file
            ensure_host_data_paths
            create_network
            start_base_services
            deploy_green
            ensure_nginx
            show_status
            ;;
        switch)
            [ -z "$2" ] && { log_error "请指定 blue 或 green"; exit 1; }
            check_dependencies
            case "$2" in
                blue) switch_to_blue ;;
                green) switch_to_green ;;
                *) log_error "无效环境: $2"; exit 1 ;;
            esac
            show_status
            ;;
        down-blue)
            check_dependencies
            down_blue
            show_status
            ;;
        down-green)
            check_dependencies
            down_green
            show_status
            ;;
        status)
            check_dependencies
            show_status
            ;;
        cleanup)
            check_dependencies
            cleanup
            ;;
        *)
            echo "Leapbud 租赁系统 — Docker 蓝绿部署"
            echo ""
            echo "  $0 blue              # 仅构建并启动蓝环境（不拆绿、不切流量）"
            echo "  $0 green             # 仅构建并启动绿环境（不拆蓝、不切流量）"
            echo "  ./switch-nginx-env.sh blue|green|status   # 手动切换入口流量（推荐）"
            echo "  $0 switch blue|green # 同上（内部调用 switch-nginx-env.sh）"
            echo "  $0 down-blue         # 停止并移除蓝环境容器"
            echo "  $0 down-green        # 停止并移除绿环境容器"
            echo "  $0 status            # 查看状态"
            echo "  $0 cleanup           # 停止所有容器"
            echo ""
            echo "HTTP:    http://localhost:3400"
            echo "HTTPS:   https://localhost:3443"
            echo "Adminer: http://localhost:3401"
            echo "Swagger: http://localhost:3400/api/docs"
            ;;
    esac
}

main "$@"
