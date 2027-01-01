# ShopFlow Windows Pre-Flight Check (PostgreSQL, RabbitMQ, Ports 3000-3005)
Write-Host "=== ShopFlow Environment Pre-Flight Check ===" -ForegroundColor Cyan

# 1. Check RabbitMQ
Write-Host "`n[1/3] Checking RabbitMQ..."
$rmqCtl = Get-Command rabbitmqctl -ErrorAction SilentlyContinue
if ($rmqCtl) {
  rabbitmqctl status | Out-Null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "  OK: rabbitmqctl status succeeded." -ForegroundColor Green
  } else {
    Write-Host "  WARN: rabbitmqctl status failed. Start RabbitMQ service first." -ForegroundColor Yellow
  }
} else {
  $rmqPort = Test-NetConnection -ComputerName localhost -Port 5672 -InformationLevel Quiet
  if ($rmqPort) {
    Write-Host "  OK: RabbitMQ port 5672 is listening." -ForegroundColor Green
  } else {
    Write-Host "  FAIL: RabbitMQ is not reachable on localhost:5672." -ForegroundColor Red
  }
}

# 2. Check PostgreSQL
Write-Host "`n[2/3] Checking PostgreSQL (localhost:5432)..."
$pgPort = Test-NetConnection -ComputerName localhost -Port 5432 -InformationLevel Quiet
if ($pgPort) {
  Write-Host "  OK: PostgreSQL port 5432 is listening." -ForegroundColor Green
} else {
  Write-Host "  FAIL: PostgreSQL is not reachable on localhost:5432." -ForegroundColor Red
}

# 3. Check ShopFlow service ports (3000-3005)
Write-Host "`n[3/3] Checking service ports (3000-3005)..."
$ports = @(3000, 3001, 3002, 3003, 3004, 3005)
foreach ($p in $ports) {
  $inUse = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
  if ($inUse) {
    Write-Host "  CONFLICT: Port $p is already in use (PID: $($inUse.OwningProcess -join ', '))" -ForegroundColor Yellow
  } else {
    Write-Host "  FREE: Port $p is available." -ForegroundColor Green
  }
}
