# 看门狗(§11.2):按服务粒度自愈,非整机盲重。
# 每 10s 探测 /api/health,连续 3 次失败则重启边缘服务进程。
$ErrorActionPreference = 'SilentlyContinue'
$root = Resolve-Path "$PSScriptRoot\..\.."
$failCount = 0
$maxFails = 3

Write-Host "[watchdog] 监护 http://localhost:8080/api/health (Ctrl+C 退出)"

while ($true) {
    Start-Sleep -Seconds 10
    $ok = $false
    try {
        $resp = Invoke-WebRequest -Uri 'http://localhost:8080/api/health' -TimeoutSec 4 -UseBasicParsing
        if ($resp.StatusCode -eq 200) { $ok = $true }
    } catch {}

    if ($ok) {
        if ($failCount -gt 0) { Write-Host "[watchdog] 服务已恢复" }
        $failCount = 0
        continue
    }

    $failCount++
    Write-Host "[watchdog] 健康检查失败 ($failCount/$maxFails) $(Get-Date -Format 'HH:mm:ss')"
    if ($failCount -lt $maxFails) { continue }

    Write-Host "[watchdog] 连续失败,重启边缘服务..."
    # 只杀占用 8080 的 node 进程(服务粒度),不动浏览器与系统
    $conn = Get-NetTCPConnection -LocalPort 8080 -State Listen
    if ($conn) { Stop-Process -Id $conn.OwningProcess -Force }
    Start-Sleep -Seconds 2
    Start-Process -FilePath "$root\scripts\windows\start-edge.cmd" -WindowStyle Minimized
    $failCount = 0
    Start-Sleep -Seconds 15
}
