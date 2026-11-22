#!/usr/bin/env bash
# One-time setup of examprep on a server that already has the shared hardening in place
# (Docker, Nginx catch-all, ufw, fail2ban, certbot webroot), as Kalpana MIS's setup does.
# Touches nothing that belongs to another project: it adds a user, two directories, one cron
# file and one logrotate file.
#
#   sudo bash setup-project.sh "<public half of the CI deploy key>"
#
# Re-running is safe: it only fills in what is missing.
set -Eeuo pipefail

[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
CI_KEY="${1:?usage: setup-project.sh \"ssh-ed25519 AAAA... examprep-ci\"}"
USER_NAME="examprep_deploy"
DIRS=(/srv/examprep /srv/examprep_qa)

echo "==> Deploy user $USER_NAME (docker group, key login only)"
id "$USER_NAME" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$USER_NAME"
usermod -aG docker "$USER_NAME"
passwd -l "$USER_NAME" >/dev/null
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "/home/$USER_NAME/.ssh"
KEYS="/home/$USER_NAME/.ssh/authorized_keys"
touch "$KEYS"
grep -qxF "$CI_KEY" "$KEYS" || echo "$CI_KEY" >> "$KEYS"
chown "$USER_NAME:$USER_NAME" "$KEYS"; chmod 600 "$KEYS"

echo "==> Instance directories"
for dir in "${DIRS[@]}"; do
  install -d -m 750 -o "$USER_NAME" -g "$USER_NAME" "$dir" "$dir/scripts" "$dir/backups" "$dir/logs"
done

echo "==> Nightly maintenance + backups (after Navyasis 02:30 and Kalpana 03:15/03:45)"
cat > /etc/cron.d/examprep <<CRON
# examprep nightly jobs. Skipped until an instance has had its first deploy.
05 4 * * * $USER_NAME [ -f /srv/examprep/.release ] && /srv/examprep/scripts/maintenance.sh >> /srv/examprep/logs/maintenance.log 2>&1
15 4 * * * $USER_NAME [ -f /srv/examprep/.release ] && /srv/examprep/scripts/backup.sh daily >> /srv/examprep/logs/backup.log 2>&1
35 4 * * * $USER_NAME [ -f /srv/examprep_qa/.release ] && /srv/examprep_qa/scripts/maintenance.sh >> /srv/examprep_qa/logs/maintenance.log 2>&1
45 4 * * * $USER_NAME [ -f /srv/examprep_qa/.release ] && /srv/examprep_qa/scripts/backup.sh daily >> /srv/examprep_qa/logs/backup.log 2>&1
CRON
chmod 644 /etc/cron.d/examprep

echo "==> Log rotation for the job logs"
cat > /etc/logrotate.d/examprep <<'ROTATE'
/srv/examprep/logs/*.log /srv/examprep_qa/logs/*.log {
    weekly
    rotate 8
    compress
    missingok
    notifempty
    copytruncate
}
ROTATE

echo "Done. Next: a .env in each directory (deploy/env.production.example), then setup-site.sh per domain."
