#!/bin/sh
# `selfdrive` — manage an installed SelfDrive (written by scripts/install.sh into ~/.selfdrive/bin).
set -eu
# the installer writes where its settings are when it copies this file (root's copy: /etc/selfdrive)
ENV_FILE="${SELFDRIVE_HOME:+$SELFDRIVE_HOME/install.env}"
ENV_FILE="${ENV_FILE:-__SD_ENV__}"
[ -f "$ENV_FILE" ] || { echo "selfdrive: kurulum bilgisi yok ($ENV_FILE)" >&2; exit 1; }
get() { grep "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-; }
SD_HOME="$(get SD_HOME)"
PORT="$(get PORT)"
SERVICE="$(get SERVICE)"
RUN_USER="$(get RUN_USER)"

sysd() { if [ "$SERVICE" = systemd-system ]; then systemctl "$@" selfdrive; else systemctl --user "$@" selfdrive; fi; }
asroot() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
case "$SD_HOME" in /?*) ;; *) echo "selfdrive: kurulum bilgisinde veri klasörü geçersiz: '$SD_HOME'" >&2; exit 1 ;; esac

# As root (sudo selfdrive …) on a server install, root only talks to systemd. Everything that touches the data
# folder (owned by the service user, whose agents can change it) runs as that user.
if [ "$(id -u)" = 0 ] && [ "$SERVICE" = systemd-system ] && [ -n "$RUN_USER" ] && [ "$RUN_USER" != root ]; then
  as_user() { su -s /bin/sh "$RUN_USER" -c 'exec "$0" "$@"' -- "$0" "$@"; }
  case "${1:-status}" in
    start | stop | restart) systemctl "$1" selfdrive; exit ;;
    logs) exec journalctl -u selfdrive -n "${2:-100}" -f ;;
    rollback) as_user rollback --no-restart && systemctl restart selfdrive; exit ;;
    uninstall)
      printf 'SelfDrive bu makineden kaldırılsın mı? Veriler (%s) silinmez. [e/H] ' "$SD_HOME"
      read -r a
      [ "$a" = e ] || [ "$a" = E ] || exit 0
      systemctl disable --now selfdrive || true
      rm -f /etc/systemd/system/selfdrive.service && systemctl daemon-reload
      su -s /bin/sh "$RUN_USER" -c 'rm -rf "$0/app" "$0/runtime" "$0/bin"' -- "$SD_HOME"
      if [ -L /usr/local/bin/selfdrive ]; then rm -f /usr/local/bin/selfdrive; fi
      rm -rf /usr/local/lib/selfdrive /etc/selfdrive
      echo "Kaldırıldı. Verileri de silmek için: rm -rf $SD_HOME   (kullanıcıyla birlikte: userdel -r $RUN_USER)"
      exit
      ;;
    *) as_user "$@"; exit ;;
  esac
fi

case "${1:-status}" in
  status)
    echo "SelfDrive $(cat "$SD_HOME/app/current/RELEASE" 2>/dev/null || echo '?')  ·  servis: $SERVICE  ·  kullanıcı: $RUN_USER  ·  veriler: $SD_HOME"
    if curl -fsS -m 2 "http://127.0.0.1:$PORT/api/auth/status" >/dev/null 2>&1; then echo "çalışıyor: http://127.0.0.1:$PORT"; else echo "çalışmıyor"; fi
    ;;
  start | stop | restart)
    case "$SERVICE" in
      launchd)
        P="$HOME/Library/LaunchAgents/dev.selfdrive.daemon.plist"
        [ "$1" != start ] && launchctl bootout "gui/$(id -u)/dev.selfdrive.daemon" 2>/dev/null || true
        [ "$1" != stop ] && launchctl bootstrap "gui/$(id -u)" "$P"
        ;;
      systemd-system) asroot systemctl "$1" selfdrive ;;
      systemd-user) systemctl --user "$1" selfdrive ;;
      *) echo "servis yok; elle: cd $SD_HOME/app/current && NODE_ENV=production SELFDRIVE_HOME=$SD_HOME $SD_HOME/runtime/node/bin/node node_modules/tsx/dist/cli.mjs server/index.ts" ;;
    esac
    ;;
  logs)
    if [ "$SERVICE" = systemd-system ]; then exec journalctl -u selfdrive -n "${2:-100}" -f; fi
    tail -n "${2:-100}" -f "$SD_HOME/daemon.log"
    ;;
  pair-code | invite)
    TOKEN="$(cat "$SD_HOME/local-token" 2>/dev/null)" || { echo "SelfDrive çalışmıyor ya da bu kullanıcı okuyamıyor (sudo ile dene)"; exit 1; }
    EP=code; [ "$1" = invite ] && EP=invite
    OUT="$(curl -sS -m 15 -X POST "http://127.0.0.1:$PORT/api/local/mesh/$EP" -H "x-selfdrive-local: $TOKEN")"
    case "$OUT" in
      *'"error"'*) echo "olmadı: $(printf '%s' "$OUT" | sed -n 's/.*"error":"\([^"]*\)".*/\1/p')"; exit 1 ;;
    esac
    if [ "$EP" = code ]; then
      echo "Eşleme kodu (10 dk, tek kullanımlık): $(printf '%s' "$OUT" | sed -n 's/.*"code":"\([^"]*\)".*/\1/p')"
      echo "Diğer makinede: Makineler → Makine ekle → bu makineyi seç, kodu yaz."
    else
      echo "Yeni makinede çalıştır (30 dk geçerli):"
      echo "  $(printf '%s' "$OUT" | sed -n 's/.*"command":"\([^"]*\)".*/\1/p')"
    fi
    ;;
  version) cat "$SD_HOME/app/current/RELEASE" ;;
  setup-link)
    C="$(cat "$SD_HOME/setup-code" 2>/dev/null || true)"
    if [ -n "$C" ]; then echo "Parolayı belirlemek için bu makinede aç: http://127.0.0.1:$PORT/#kurulum=$C"; else echo "Parola zaten belirlenmiş (unuttuysan: selfdrive reset-password)"; fi
    ;;
  reset-password)
    printf 'Parola silinsin ve herkesin oturumu kapansın mı? [e/H] '
    read -r a
    [ "$a" = e ] || [ "$a" = E ] || exit 0
    cd "$SD_HOME/app/current" && SELFDRIVE_HOME="$SD_HOME" "$SD_HOME/runtime/node/bin/node" scripts/reset-password.mjs "$PORT"
    ;;
  rollback)
    CUR="$(readlink "$SD_HOME/app/current")"
    OTHER="$(for d in "$SD_HOME"/app/*; do [ -d "$d" ] && [ ! -L "$d" ] && [ "$d" != "$CUR" ] && echo "$d"; done | tail -n 1)"
    [ -n "$OTHER" ] || { echo "geri dönülecek önceki sürüm yok"; exit 1; }
    ln -sfn "$OTHER" "$SD_HOME/app/current"
    echo "önceki sürüme dönüldü: $(basename "$OTHER")"
    [ "${2:-}" = --no-restart ] || "$0" restart
    ;;
  update)
    echo "Güncellemek için: kaynak makinede Makineler → Yeni makineye kur komutunu bu makinede yeniden çalıştır."
    echo "(Veriler, eşleşmeler ve kurulu ajan araçları korunur.)"
    ;;
  uninstall)
    printf 'SelfDrive bu makineden kaldırılsın mı? Veriler (%s) silinmez. [e/H] ' "$SD_HOME"
    read -r a
    [ "$a" = e ] || [ "$a" = E ] || exit 0
    case "$SERVICE" in
      launchd) launchctl bootout "gui/$(id -u)/dev.selfdrive.daemon" 2>/dev/null || true; rm -f "$HOME/Library/LaunchAgents/dev.selfdrive.daemon.plist" ;;
      systemd-system) asroot systemctl disable --now selfdrive || true; asroot rm -f /etc/systemd/system/selfdrive.service; asroot systemctl daemon-reload ;;
      systemd-user) systemctl --user disable --now selfdrive || true; rm -f "$HOME/.config/systemd/user/selfdrive.service"; systemctl --user daemon-reload ;;
    esac
    rm -rf "$SD_HOME/app" "$SD_HOME/runtime"
    for l in /usr/local/bin/selfdrive "$HOME/.local/bin/selfdrive"; do [ -L "$l" ] && rm -f "$l" 2>/dev/null || true; done
    echo "Kaldırıldı. Verileri de silmek için: rm -rf $SD_HOME"
    ;;
  *) echo "kullanım: selfdrive status | start | stop | restart | logs [n] | pair-code | invite | setup-link | reset-password | version | rollback | update | uninstall" ;;
esac
