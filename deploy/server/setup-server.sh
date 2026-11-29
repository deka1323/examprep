#!/usr/bin/env bash
# One-time base setup of a fresh Ubuntu server that hosts several projects side by side
# (examprep, later Sprengal ERP and others). It owns only what every project shares: users,
# SSH, firewall, fail2ban, the host Nginx and its catch-all site, certbot, Docker's daemon
# settings, swap, time zone and updates. Each project then adds only its own files with its own
# setup-project.sh / setup-site.sh, under its own names, and never touches another project's.
#
# Two steps, so you can't lock yourself out:
#
#   sudo bash setup-server.sh base <admin-user>       # everything except closing root/password SSH
#   ssh <admin-user>@<server> 'sudo -n true && docker ps'   # from your machine: must work
#   sudo bash setup-server.sh lock-ssh <admin-user>   # key-only SSH, no root login
#
# The admin user gets root's authorized keys, passwordless sudo and the docker group. Re-running
# either step is safe: it only fills in or rewrites its own files.
set -Eeuo pipefail

USAGE="usage: setup-server.sh <base|lock-ssh> <admin-user>"
STEP="${1:?$USAGE}"
ADMIN="${2:?$USAGE}"
[[ $EUID -eq 0 ]] || { echo "run as root (sudo)"; exit 1; }
[[ "$ADMIN" =~ ^[a-z][a-z0-9_-]{1,30}$ ]] || { echo "admin user: lowercase letters, digits, - or _"; exit 1; }
[[ "$ADMIN" != root ]] || { echo "the admin user can't be root"; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[[ "$ID" == ubuntu ]] || { echo "written for Ubuntu (found $ID)"; exit 1; }

TIMEZONE="Asia/Kolkata"
SWAP_SIZE="4G"

base() {
  echo "==> Time zone $TIMEZONE (cron times in every project are IST)"
  timedatectl set-timezone "$TIMEZONE"

  echo "==> Packages"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get upgrade -yq
  apt-get install -yq --no-install-recommends \
    nginx certbot fail2ban rclone ufw unattended-upgrades gettext-base curl ca-certificates

  echo "==> Automatic security updates (no automatic reboot)"
  cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
APT
  cat > /etc/apt/apt.conf.d/52server-setup <<'APT'
// From setup-server.sh. Security updates install nightly; reboots stay a human decision
// (check /var/run/reboot-required), so no project restarts at a surprising time.
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
APT

  echo "==> Swap ($SWAP_SIZE) as a safety buffer for memory spikes"
  if ! swapon --show --noheadings | grep -q .; then
    fallocate -l "$SWAP_SIZE" /swapfile
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
    swapon /swapfile
  fi
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab

  echo "==> Kernel settings"
  cat > /etc/sysctl.d/60-server-setup.conf <<'SYSCTL'
# From setup-server.sh. Use swap only under real pressure.
vm.swappiness = 10
vm.vfs_cache_pressure = 50
# No ICMP redirects or source routing; SYN flood protection.
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv6.conf.default.accept_redirects = 0
net.ipv4.tcp_syncookies = 1
SYSCTL
  sysctl --quiet --system

  echo "==> Journal capped at 1 GB"
  install -d /etc/systemd/journald.conf.d
  printf '[Journal]\nSystemMaxUse=1G\n' > /etc/systemd/journald.conf.d/60-server-setup.conf
  systemctl restart systemd-journald

  echo "==> Admin user $ADMIN (root's SSH keys, sudo, docker)"
  id "$ADMIN" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$ADMIN"
  usermod -aG sudo,docker "$ADMIN"
  passwd -l "$ADMIN" >/dev/null
  install -d -m 700 -o "$ADMIN" -g "$ADMIN" "/home/$ADMIN/.ssh"
  KEYS="/home/$ADMIN/.ssh/authorized_keys"
  touch "$KEYS"
  if [[ -s /root/.ssh/authorized_keys ]]; then
    while IFS= read -r key; do
      [[ -z "$key" || "$key" == \#* ]] && continue
      grep -qxF "$key" "$KEYS" || echo "$key" >> "$KEYS"
    done < /root/.ssh/authorized_keys
  fi
  chown "$ADMIN:$ADMIN" "$KEYS"; chmod 600 "$KEYS"
  [[ -s "$KEYS" ]] || { echo "no SSH key for $ADMIN: add one to /root/.ssh/authorized_keys first"; exit 1; }
  SUDOERS="/etc/sudoers.d/90-$ADMIN"
  echo "$ADMIN ALL=(ALL) NOPASSWD:ALL" > "$SUDOERS.tmp"
  chmod 440 "$SUDOERS.tmp"
  visudo -cqf "$SUDOERS.tmp" && mv "$SUDOERS.tmp" "$SUDOERS"

  echo "==> Docker: published ports default to loopback, logs capped, containers survive restarts"
  # Docker's published ports bypass ufw. With "ip" set, a port written as "3000:3000" binds
  # 127.0.0.1 instead of every interface, so a project's mistake can't open a port to the
  # internet. Only Nginx (host, ports 80/443) faces the internet.
  cat > /etc/docker/daemon.json.new <<'JSON'
{
  "ip": "127.0.0.1",
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "live-restore": true,
  "default-address-pools": [
    { "base": "172.17.0.0/12", "size": 24 },
    { "base": "192.168.0.0/16", "size": 24 }
  ]
}
JSON
  dockerd --validate --config-file /etc/docker/daemon.json.new >/dev/null
  if ! cmp -s /etc/docker/daemon.json.new /etc/docker/daemon.json; then
    [[ -f /etc/docker/daemon.json && ! -f /etc/docker/daemon.json.orig ]] && cp /etc/docker/daemon.json /etc/docker/daemon.json.orig
    mv /etc/docker/daemon.json.new /etc/docker/daemon.json
    systemctl restart docker
  else
    rm -f /etc/docker/daemon.json.new
  fi

  echo "==> Docker image cleanup that keeps rollback images"
  # The provider's daily `docker image prune -af --filter until=24h` deletes the previous
  # release's images a day after a deploy, so rollback would fail. Each project's deploy script
  # prunes its own images and keeps its release history. Renamed (cron skips names with a
  # dot), not deleted.
  if [[ -f /etc/cron.d/docker-image-prune ]]; then
    mv /etc/cron.d/docker-image-prune /etc/cron.d/docker-image-prune.disabled
  fi
  cat > /etc/cron.d/server-docker-cleanup <<'CRON'
# From setup-server.sh. Sunday 05:30: only dangling (untagged) images and build cache.
30 5 * * 0 root docker image prune -f >/dev/null 2>&1; docker builder prune -f >/dev/null 2>&1
CRON
  chmod 644 /etc/cron.d/server-docker-cleanup
  if [[ -f /etc/cron.d/docker-builder-prune ]]; then
    mv /etc/cron.d/docker-builder-prune /etc/cron.d/docker-builder-prune.disabled
  fi

  echo "==> Nginx: catch-all site, certbot webroot, no version banner"
  install -d -m 755 /var/www/letsencrypt
  rm -f /etc/nginx/sites-enabled/default
  # Ubuntu's nginx.conf already sets server_tokens, so change it there (a second one is an error).
  rm -f /etc/nginx/conf.d/00-server-setup.conf
  if grep -qE '^\s*server_tokens\s' /etc/nginx/nginx.conf; then
    sed -i -E 's/^(\s*)server_tokens\s+[a-z]+;.*/\1server_tokens off; # setup-server.sh/' /etc/nginx/nginx.conf
  else
    sed -i -E 's/^(\s*)include \/etc\/nginx\/conf\.d\/\*\.conf;/\1server_tokens off; # setup-server.sh\n&/' /etc/nginx/nginx.conf
  fi
  cat > /etc/nginx/sites-available/000-catch-all <<'NGINX'
# From setup-server.sh. Answers requests for names no project has claimed: certificate
# challenges for any domain (so a project can get its certificate before its site exists),
# nothing else. Unknown names on 443 get no certificate at all.
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/letsencrypt;
        default_type text/plain;
    }
    location / {
        return 444;
    }
}

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    server_name _;
    ssl_reject_handshake on;
}
NGINX
  ln -sf /etc/nginx/sites-available/000-catch-all /etc/nginx/sites-enabled/000-catch-all
  nginx -t
  systemctl enable --now nginx >/dev/null
  systemctl reload nginx

  echo "==> certbot: reload Nginx after each renewal"
  install -d /etc/letsencrypt/renewal-hooks/deploy
  cat > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx <<'HOOK'
#!/bin/sh
# From setup-server.sh.
nginx -t -q && systemctl reload nginx
HOOK
  chmod 755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
  systemctl enable --now certbot.timer >/dev/null 2>&1 || true

  echo "==> Firewall: SSH (rate-limited), HTTP and HTTPS only"
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw limit 22/tcp comment 'SSH' >/dev/null
  ufw allow 80/tcp comment 'HTTP' >/dev/null
  ufw allow 443/tcp comment 'HTTPS' >/dev/null
  ufw --force enable >/dev/null

  echo "==> fail2ban: SSH, Nginx rate limits, repeat offenders"
  cat > /etc/fail2ban/jail.d/server-setup.local <<'JAIL'
# From setup-server.sh.
[DEFAULT]
bantime  = 1h
findtime = 10m
maxretry = 5
ignoreip = 127.0.0.1/8 ::1

[sshd]
enabled = true
backend = systemd

# Every project's sites log to /var/log/nginx/<domain>.error.log; requests over a site's
# limit_req zone land there.
[nginx-limit-req]
enabled  = true
port     = http,https
logpath  = /var/log/nginx/*error.log
maxretry = 10

[recidive]
enabled  = true
bantime  = 1w
findtime = 1d
JAIL
  systemctl enable fail2ban >/dev/null
  systemctl restart fail2ban

  echo "==> /srv: one directory per project and instance"
  install -d -m 755 /srv
  cat > /srv/README.md <<'DOC'
# Projects on this server

Written by examprep's deploy/server/setup-server.sh. Keep it current when a project is added.

| Rule | |
| ---- | - |
| Directory | `/srv/<project>` (live) and `/srv/<project>_qa`; the compose project is the directory name |
| User | one deploy user per project (`<project>_deploy`), key login only, CI key only |
| Ports | loopback only (`127.0.0.1:<port>`), from the project's own range below |
| Databases | each instance runs its own Postgres container, no published port |
| Internet | only the host Nginx (80/443); sites in `/etc/nginx/sites-available/<domain>`, shared pieces in `/etc/nginx/conf.d/<project>-*.conf` |
| Certificates | `setup-site.sh` per domain through certbot's webroot `/var/www/letsencrypt` |
| Cron | `/etc/cron.d/<project>`, in the project's night slot below (server time is IST) |
| Limits | every container has CPU and memory limits |
| Backups | nightly, copied off the server with rclone |

| Project | Ports | Night slot (IST) |
| ------- | ----- | ---------------- |
| examprep | 3021–3039 (live 3021–3029, qa 3031–3039) | 03:40–04:50 (content engine from 00:30) |
| sprengal-erp (planned) | 3041–3049 | 02:30–03:15 |
| next project | 3051–3059 | 01:30–02:15 |
| server | – | Sunday 05:30 Docker cleanup |
DOC

  echo
  echo "Base setup done. Before lock-ssh, check from your machine:"
  echo "  ssh $ADMIN@<this-server> 'sudo -n true && docker ps'"
}

lock_ssh() {
  KEYS="/home/$ADMIN/.ssh/authorized_keys"
  id "$ADMIN" >/dev/null 2>&1 || { echo "$ADMIN doesn't exist: run the base step first"; exit 1; }
  [[ -s "$KEYS" ]] || { echo "$KEYS is empty: $ADMIN couldn't log in"; exit 1; }
  sudo -l -U "$ADMIN" | grep -q NOPASSWD || { echo "$ADMIN has no sudo: run the base step first"; exit 1; }

  echo "==> SSH: keys only, no root login"
  # sshd uses the first value it reads for each setting, and the drop-ins are read in name
  # order, so 00- wins over the provider's 50-cloud-init.conf.
  cat > /etc/ssh/sshd_config.d/00-server-setup.conf <<'SSHD'
# From setup-server.sh.
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitEmptyPasswords no
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowAgentForwarding no
# Local forwards only: the admin user's tunnels to loopback dashboards (ssh -L).
AllowTcpForwarding local
ClientAliveInterval 300
ClientAliveCountMax 2
SSHD
  sshd -t
  systemctl reload ssh
  echo "Done. Sessions already open stay open. Root's password still works on the provider's"
  echo "browser console, for emergencies."
}

case "$STEP" in
  base) base ;;
  lock-ssh) lock_ssh ;;
  *) echo "$USAGE"; exit 1 ;;
esac
