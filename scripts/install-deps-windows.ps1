#Requires -RunAsAdministrator
<#
  ShopFlow Native Host Dependency Installer (Windows — No Docker)
  - Installs PostgreSQL 16 as a Windows service (password: postgres)
  - Installs Erlang + RabbitMQ (if not already installed), syncs Windows Erlang cookie,
    restarts RabbitMQ so rabbitmq_management is active on :15672
  - Initializes all 5 ShopFlow databases via scripts/init-databases.sql
#>
$ErrorActionPreference = 'Stop'

# 1. Install PostgreSQL 16 if not already installed
$pgBin = "C:\Program Files\PostgreSQL\16\bin"
if (-not (Test-Path "$pgBin\psql.exe")) {
  Write-Host "=== Installing PostgreSQL 16 (native Windows service) ===" -ForegroundColor Cyan
  choco install postgresql16 --params '"/Password:postgres"' -y
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Chocolatey failed (exit $LASTEXITCODE); retrying..." -ForegroundColor Yellow
    Start-Sleep -Seconds 3
    choco install postgresql16 --params '"/Password:postgres"' -y --force
  }
} else {
  Write-Host "=== PostgreSQL 16 already installed ===" -ForegroundColor Green
}

# 2. Install RabbitMQ (with Erlang) if not already installed
if (-not (Get-Service RabbitMQ -ErrorAction SilentlyContinue)) {
  Write-Host "`n=== Installing Erlang + RabbitMQ (native Windows service) ===" -ForegroundColor Cyan
  choco install rabbitmq -y
} else {
  Write-Host "`n=== RabbitMQ already installed ===" -ForegroundColor Green
}

# Refresh PATH
$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
            [System.Environment]::GetEnvironmentVariable("Path", "User")
if (Test-Path $pgBin) { $env:Path = "$pgBin;$env:Path" }

$rmqSbin = Get-ChildItem "C:\Program Files\RabbitMQ Server\rabbitmq_server-*\sbin" -ErrorAction SilentlyContinue |
           Select-Object -First 1 -ExpandProperty FullName
if ($rmqSbin) { $env:Path = "$rmqSbin;$env:Path" }

# 3. Sync Windows Erlang cookie (SYSTEM service cookie -> current user home) so rabbitmqctl works
$sysCookie = "C:\Windows\System32\config\systemprofile\.erlang.cookie"
$usrCookie = Join-Path $env:USERPROFILE ".erlang.cookie"
if (Test-Path $sysCookie) {
  Copy-Item -Path $sysCookie -Destination $usrCookie -Force
  Write-Host "Synced Erlang cookie to $usrCookie" -ForegroundColor Green
}

Write-Host "`n=== Enabling RabbitMQ Management Plugin & Restarting Service ===" -ForegroundColor Cyan
rabbitmq-plugins enable rabbitmq_management
Restart-Service RabbitMQ
Start-Sleep -Seconds 4
rabbitmqctl status

# 4. Ensure PostgreSQL service is running and initialize ShopFlow databases
$pgSvc = Get-Service | Where-Object { $_.Name -like 'postgresql*' } | Select-Object -First 1
if ($pgSvc -and $pgSvc.Status -ne 'Running') {
  Start-Service $pgSvc.Name
  Start-Sleep -Seconds 3
}

Write-Host "`n=== Initializing ShopFlow PostgreSQL User & Databases ===" -ForegroundColor Cyan
$env:PGPASSWORD = "postgres"
& "$pgBin\psql.exe" -U postgres -h localhost -p 5432 -f "$PSScriptRoot\init-databases.sql"

Write-Host "`n=== All Host Dependencies Ready! ===" -ForegroundColor Green
Write-Host "PostgreSQL 16 : localhost:5432 (user: shopflow / shopflow_dev)"
Write-Host "RabbitMQ AMQP : localhost:5672 (guest / guest)"
Write-Host "RabbitMQ UI   : http://localhost:15672 (guest / guest)"
