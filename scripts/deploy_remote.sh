#!/bin/bash
# 把本仓库的改动发到 lessonbench.site 那台服务器。
#
#   ./scripts/deploy_remote.sh                 # 全量：上传源码 → 服务器上重建镜像 → 重启 → 自检
#   ./scripts/deploy_remote.sh --fast <路径>…  # 快发：只把这些文件塞进运行中的容器并重启（~20s）
#   ./scripts/deploy_remote.sh --verify        # 只跑自检
#
# --fast 适合改 channel/web/** 的前端资源、模板、以及单个 .py：镜像不重建，
# 容器里 /app 是镜像层，docker cp 覆盖后再 restart 就生效。确认没问题后再跑一次
# 全量，把改动烘进镜像，否则下一次任何重建都会把它冲掉。
set -euo pipefail

# The SSH target stays out of this public repo: export it locally, e.g. user@host.
HOST=${COW_DEPLOY_HOST:?set COW_DEPLOY_HOST to the deploy SSH target, e.g. user@host}
PUBLIC=${COW_PUBLIC_URL:-https://lessonbench.site:8443}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC_ON_HOST=/opt/cowagent/src

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

verify() {
  echo "== 自检 =="
  printf '  公网 %s -> ' "$PUBLIC"
  curl -s -m 15 -o /dev/null -w '%{http_code}\n' "$PUBLIC/"
  printf '  容器状态         '
  ssh -o BatchMode=yes "$HOST" 'sudo docker ps --format "{{.Names}} {{.Status}}" | head -1'
  printf '  roster           '
  ssh -o BatchMode=yes "$HOST" "sudo python3 -c \"import json;print([a['id'] for a in json.load(open('/opt/cowagent/workspace/agents/team.json'))['agents']])\""
  printf '  错误日志(近5m)   '
  ssh -o BatchMode=yes "$HOST" 'sudo docker logs --since 5m cowagent 2>&1 | grep -cE "Traceback|\[ERROR\]" || true'
}

case "${1:-}" in
  --verify) verify; exit 0 ;;
  –h|--help|-h) usage ;;
esac

if [ "${1:-}" = "--fast" ]; then
  shift
  [ $# -gt 0 ] || usage
  echo "== 快发 ${#} 个文件 =="
  for f in "$@"; do
    rel=${f#"$ROOT"/}
    dest=/app/$rel
    echo "  $rel"
    scp -q -o BatchMode=yes "$f" "$HOST:/tmp/fastpatch"
    ssh -o BatchMode=yes "$HOST" "sudo docker cp /tmp/fastpatch cowagent:$dest && sudo docker exec -u 0 cowagent chown agent:agent $dest && rm -f /tmp/fastpatch"
  done
  ssh -o BatchMode=yes "$HOST" 'sudo docker restart cowagent >/dev/null'
  sleep 18
  verify
  cat <<'EOF'

提醒：--fast 只改了运行中的容器。确认无误后跑一次全量（不带参数），
否则下次重建镜像改动就丢了。
EOF
  exit 0
fi

echo "== 全量：上传源码 =="
tar -czf /tmp/cow-deploy-src.tgz -C "$ROOT" \
  --exclude='./.git' --exclude='./.venv' --exclude='./desktop' --exclude='./tests' \
  --exclude='./run.log' --exclude='./config.json' --exclude='./user_datas.pkl' \
  --exclude='./__pycache__' --exclude='*/__pycache__' --exclude='./.pytest_cache' \
  --exclude='./.ruff_cache' --exclude='./tmp' --exclude='./.preview_secret' \
  --exclude='*.pyc' --exclude='._*' --exclude='*/._*' . 2>/dev/null || true
ls -lh /tmp/cow-deploy-src.tgz | awk '{print "  包大小", $5}'
scp -q -o BatchMode=yes /tmp/cow-deploy-src.tgz "$HOST:/tmp/"
rm -f /tmp/cow-deploy-src.tgz

echo "== 服务器上解包 + 重建镜像（约 2 分钟）=="
ssh -o BatchMode=yes "$HOST" "set -e
  sudo mkdir -p $SRC_ON_HOST
  sudo tar -xzf /tmp/cow-deploy-src.tgz -C $SRC_ON_HOST 2>/dev/null
  rm -f /tmp/cow-deploy-src.tgz
  cd $SRC_ON_HOST
  sudo docker build -q -f docker/Dockerfile.latest -t cowagent:prod \
    --build-arg USE_CN_MIRROR=true --build-arg TZ=Asia/Shanghai . 2>&1 | tail -1
  cd /opt/cowagent
  sudo docker compose -f docker-compose.prod.yml up -d 2>&1 | tail -1
  sleep 18"

verify
