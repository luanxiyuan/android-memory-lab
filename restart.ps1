# 重启 Windows 开发版客户端（对应 macOS 的 restart.sh）。
# 流程：优雅退出当前工程的客户端并等待采集记录保存 -> 启动客户端。
# Windows 版由 Electron 直接加载源码，无需重新构建。
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Main = Join-Path $Root 'native\windows\main.cjs'
Set-Location $Root

function Fail([string]$message) {
  [Console]::Error.WriteLine($message)
  exit 1
}

if ([System.Environment]::OSVersion.Platform -ne 'Win32NT') {
  Fail '此脚本用于重启 Windows 客户端。macOS 请运行 restart.sh，浏览器版请运行 npm run web。'
}
if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  Fail '需要 Node.js 20+ 和 npm，请先安装 Node.js LTS。'
}
$major = [int](& node -p "process.versions.node.split('.')[0]")
if ($major -lt 20) { Fail '需要 Node.js 20 或以上。' }

# 只匹配当前工程的 Electron 主进程（按入口文件完整路径；子进程带 --type= 参数，排除）。
function Get-ClientPids {
  @(Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" |
    Where-Object {
      $_.CommandLine -and
      $_.CommandLine.IndexOf($Main, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      $_.CommandLine -notmatch '--type=' } |
    ForEach-Object { $_.ProcessId })
}

$clients = Get-ClientPids
if ($clients.Count -gt 0) {
  Write-Host '正在退出客户端并保存采集记录…'
  # 不带 /F 的 taskkill 只发送窗口关闭请求，客户端会先保存当前轮次再退出。
  foreach ($id in $clients) { & taskkill.exe /PID $id | Out-Null }
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-ClientPids).Count -gt 0) {
    if ((Get-Date) -ge $deadline) {
      Fail '客户端尚未退出，已取消重启。请等待采集记录保存完成后重试。'
    }
    Start-Sleep -Seconds 1
  }
}

if (-not (Test-Path (Join-Path $Root 'node_modules\electron\dist\electron.exe'))) {
  Write-Host '正在安装依赖（electron）…'
  & npm.cmd install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Fail 'npm install 失败。' }
}
Write-Host '正在启动客户端…'
& npm.cmd start
if ($LASTEXITCODE -ne 0) { Fail '客户端启动失败。' }
