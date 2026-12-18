#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ -d 'dist/Android Memory Lab.app' ]]; then
  open 'dist/Android Memory Lab.app'
  exit 0
fi
if ! command -v node >/dev/null; then
  echo '需要 Node.js 20 或以上。请先安装 Node.js LTS。'
  read '?按 Enter 关闭…'
  exit 1
fi
node scripts/launch-mac.mjs
