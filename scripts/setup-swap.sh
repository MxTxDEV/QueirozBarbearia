#!/usr/bin/env bash
# Cria (uma vez) um arquivo de swap no SERVIDOR (VPS) onde o Coolify roda. Uso, como root, direto no servidor:
#
#   curl -fsSL https://raw.githubusercontent.com/MxTxDEV/queirozbarbearia/main/scripts/setup-swap.sh | sudo bash
#   # ou, com outro tamanho (em GB):  sudo bash scripts/setup-swap.sh 4
#
# Por que NÃO está no Dockerfile: swap é um recurso do kernel do servidor, não da imagem. Um RUN no Dockerfile
# não consegue ativá-lo (o build roda sem privilégio) e, mesmo se conseguisse, sumiria junto com o container.
# Com o swap ativo no servidor, o build do Docker (e o app) passam a usá-lo sozinhos.
set -euo pipefail

SIZE_GB="${1:-2}"
SWAPFILE="/swapfile"

if [ "$(id -u)" -ne 0 ]; then
  echo "Rode como root (sudo)." >&2
  exit 1
fi

if swapon --show=NAME --noheadings | grep -qx "$SWAPFILE"; then
  echo "Swap já ativo em $SWAPFILE:"
  swapon --show
  exit 0
fi

if [ ! -f "$SWAPFILE" ]; then
  echo "Criando $SWAPFILE de ${SIZE_GB}GB..."
  fallocate -l "${SIZE_GB}G" "$SWAPFILE" 2>/dev/null || dd if=/dev/zero of="$SWAPFILE" bs=1M count=$((SIZE_GB * 1024)) status=progress
  chmod 600 "$SWAPFILE"
  mkswap "$SWAPFILE" >/dev/null
fi

swapon "$SWAPFILE"

# Mantém depois de reiniciar o servidor.
grep -qs "^$SWAPFILE " /etc/fstab || echo "$SWAPFILE none swap sw 0 0" >> /etc/fstab

# Usa o swap só quando a RAM está acabando (padrão 60 usa cedo demais).
echo "vm.swappiness=10" > /etc/sysctl.d/99-swap.conf
sysctl -q -p /etc/sysctl.d/99-swap.conf || true

echo "Pronto. Memória e swap agora:"
free -h
