#!/usr/bin/env bash
# Gera o programa do pendrive. Precisa do Go instalado (https://go.dev/dl).
# Uso: ./compilar.sh          -> Windows (pendrive/programa/estudos.exe)
#      ./compilar.sh todos    -> também Linux e macOS
set -euo pipefail
cd "$(dirname "$0")/servidor"
saida=../pendrive/programa
flags=(-trimpath -ldflags "-s -w")
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build "${flags[@]}" -o "$saida/estudos.exe" .
if [[ "${1:-}" == "todos" ]]; then
  GOOS=linux  GOARCH=amd64 CGO_ENABLED=0 go build "${flags[@]}" -o "$saida/estudos-linux" .
  GOOS=darwin GOARCH=arm64 CGO_ENABLED=0 go build "${flags[@]}" -o "$saida/estudos-mac" .
fi
ls -lh "$saida"
