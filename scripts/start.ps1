# 一键启动：生成配置 → 拉起基础设施 → 构建前端（如未构建）→ 启动后端
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host '[1/4] 生成配置 (.env / deploy/*.yaml)'
python scripts/bootstrap.py

Write-Host '[2/4] 启动基础设施 (redis / livekit / egress / minio)'
docker compose up -d

Write-Host '[3/4] 等待 LiveKit 就绪'
for ($i = 0; $i -lt 60; $i++) {
  try {
    Invoke-WebRequest -Uri 'http://127.0.0.1:7880' -UseBasicParsing -TimeoutSec 2 | Out-Null
    break
  } catch {
    Start-Sleep -Seconds 1
  }
}

if (-not (Test-Path 'frontend/dist/index.html')) {
  Write-Host '[4/4] 构建前端'
  Push-Location frontend
  npm install --no-audit --no-fund
  npm run build
  Pop-Location
} else {
  Write-Host '[4/4] 前端已构建，跳过'
}

Write-Host ''
Write-Host '启动后端: http://127.0.0.1:8000  (API 文档 /api/docs)'
Write-Host 'MinIO 控制台: http://127.0.0.1:9001'
uv run --project backend uvicorn app.main:app --host 0.0.0.0 --port 8000
