#!/bin/zsh
# Finder에서 더블클릭하면 앱을 실행한다.
cd "${0:A:h}" || exit 1
[[ -d node_modules ]] || npm install || exit 1
npm start
