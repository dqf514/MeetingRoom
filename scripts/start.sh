#!/usr/bin/env bash
# 一键启动：生成配置 → 拉起基础设施 → 构建前端（如未构建）→ 启动后端
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PY="$(command -v python3 || command -v python)"

echo "[1/4] 生成配置 (.env / deploy/*.yaml)"
"$PY" scripts/bootstrap.py

echo "[2/4] 启动基础设施 (redis / livekit / egress / minio)"
docker compose up -d

echo "[3/4] 等待 LiveKit 就绪"
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:7880" >/dev/null 2>&1; then break; fi
  sleep 1
done

if [ ! -f frontend/dist/index.html ]; then
  echo "[4/4] 构建前端"
  (cd frontend && npm install --no-audit --no-fund && npm run build)
else
  echo "[4/4] 前端已构建，跳过"
fi

echo
echo "启动后端: http://127.0.0.1:8000  (API 文档 /api/docs)"
echo "MinIO 控制台: http://127.0.0.1:9001"
exec uv run --project backend uvicorn app.main:app --host 0.0.0.0 --port 8000
