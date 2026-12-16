#!/usr/bin/env bash
set -euo pipefail

archive=${1:?pass the uploaded archive path}
expected=${2:?pass the archive SHA-256}
printf '%s  %s\n' "$expected" "$archive" | sha256sum --check --strict

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
    sudo -n apt-get install -y nodejs npm
fi
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) process.exit(1)'

release=$(mktemp -d "$HOME/zhixu-release.XXXXXXXX")
chmod 755 "$release"
tar --extract --gzip --file "$archive" --directory "$release" --no-same-owner --no-same-permissions
cd "$release/research-onboarding"
# jsdom only parses HTML here. PDF.js uses its own optional canvas 0.x dependency.
npm ci --omit=dev --ignore-scripts --legacy-peer-deps --no-audit --no-fund
pnpm --dir pi-harness install --prod --frozen-lockfile --ignore-scripts
node --check server.cjs
node runtime-check.cjs
node -e 'require("jsdom"); import("pdfjs-dist/legacy/build/pdf.mjs").catch(e => { console.error(e.message); process.exitCode = 1; })'

sudo -n install -d -m 0755 /opt/zhixu /opt/zhixu/releases
sudo -n install -d -m 0700 /etc/zhixu
target="/opt/zhixu/releases/${release##*/}"
sudo -n cp -R -- "$release" "$target"
sudo -n chown -R root:root "$target"
if ! getent passwd zhixu-workbench >/dev/null; then
    sudo -n useradd --system --user-group --no-create-home --shell /usr/sbin/nologin zhixu-workbench
fi

node_exe=$(command -v node)
sudo -n tee /etc/systemd/system/zhixu-workbench.service >/dev/null <<EOF
[Unit]
Description=Zhixu writing workbench
After=network-online.target
Wants=network-online.target

[Service]
User=zhixu-workbench
WorkingDirectory=$target/research-onboarding
Environment=HOST=127.0.0.1
Environment=PORT=8766
StateDirectory=zhixu-workbench
StateDirectoryMode=0700
Environment=ZHIXU_DATA_DIR=/var/lib/zhixu-workbench
Environment=WORKBENCH_DISABLE_LOCAL_INTEGRATIONS=1
EnvironmentFile=-/etc/zhixu/workbench.env
ExecStart=$node_exe $target/research-onboarding/server.cjs
Restart=on-failure
RestartSec=5s
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
sudo -n systemctl daemon-reload
sudo -n systemctl enable zhixu-workbench.service
sudo -n systemctl restart zhixu-workbench.service
curl --fail --silent --show-error --retry 5 --retry-connrefused http://127.0.0.1:8766/api/ai/status
printf '\nRelease: %s\n' "$target"
