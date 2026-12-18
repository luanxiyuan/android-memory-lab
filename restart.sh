#!/bin/bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP="$ROOT/dist/Android Memory Lab.app"
EXECUTABLE="$APP/Contents/MacOS/AndroidMemoryLab"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$ROOT"

if [[ "$(uname -s)" != Darwin ]]; then
  echo '此脚本用于重启 macOS 客户端。浏览器版请运行 npm run web。' >&2
  exit 1
fi
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo '需要 Node.js 20+ 和 npm，请先安装 Node.js LTS。' >&2
  exit 1
fi
node -e 'if (Number(process.versions.node.split(".")[0]) < 20) { console.error("需要 Node.js 20 或以上。"); process.exit(1); }'

# 按完整可执行文件路径匹配，只处理当前工程的客户端。
client_pids() {
  ps -axo pid=,comm= | while read -r pid executable; do
    if [[ "$executable" == "$EXECUTABLE" ]]; then
      echo "$pid"
    fi
  done
}

if [[ -n "$(client_pids)" ]]; then
  echo '正在退出客户端并保存采集记录…'
  /usr/bin/osascript - "$APP" <<'APPLESCRIPT'
on run argv
  tell application (item 1 of argv) to quit
end run
APPLESCRIPT
  deadline=$((SECONDS + 60))
  while [[ -n "$(client_pids)" ]]; do
    if (( SECONDS >= deadline )); then
      echo '客户端尚未退出，已取消重启。请等待采集记录保存完成后重试。' >&2
      exit 1
    fi
    sleep 1
  done
fi

echo '正在重新构建客户端…'
npm run build:mac
echo '正在启动客户端…'
npm start
