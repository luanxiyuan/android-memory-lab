#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  echo '需要 Node.js 20 或以上。请先安装 Node.js LTS。'
  read '?按 Enter 关闭…'
  exit 1
fi
node scripts/open-web.mjs
