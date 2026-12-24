#!/usr/bin/env bash
#
# Installs Google Chrome (stable), which renders the admin's question-paper
# PDFs (src/server/services/paper-pdf.ts). Safe to re-run: does nothing when
# Chrome is already installed.
#
#   sudo bash /opt/avkvisions/deploy/install-chrome.sh
#
set -euo pipefail

if command -v google-chrome-stable >/dev/null 2>&1; then
  echo "==> Google Chrome present: $(google-chrome-stable --version)"
  exit 0
fi

echo "==> Installing Google Chrome (for question-paper PDFs)"
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://dl.google.com/linux/linux_signing_key.pub \
  | gpg --dearmor --yes -o /etc/apt/keyrings/google-chrome.gpg
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
  > /etc/apt/sources.list.d/google-chrome.list
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq google-chrome-stable
echo "==> $(google-chrome-stable --version)"
