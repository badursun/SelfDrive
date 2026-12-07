#!/bin/sh
# SelfDrive installer — macOS (launchd) and Linux (systemd), glibc, x64/arm64.
#
#   From a paired SelfDrive: Makineler → "Yeni makineye kur" gives a one-line command with everything filled in.
#   From GitHub:             curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
#   From another release:    SELFDRIVE_FROM=<release base URL> sh install.sh
#
# What it does: downloads the bundle and the official Node.js build named in the release manifest, checks both
# against the sha256 pinned there, installs into ~/.selfdrive (app/, runtime/, bin/), sets up a service that starts
# at boot, and (when it came from a paired machine) pairs with that machine. Running it again updates SelfDrive and
# keeps the data. On Linux as root it creates a "selfdrive" system user and runs as that user, never as root:
# agents with bypass permissions are a shell.
#
# Environment: SELFDRIVE_FROM, SELFDRIVE_PORT (1881), SELFDRIVE_HOME, SELFDRIVE_NAME (machine name),
#              SELFDRIVE_NO_SERVICE=1 (install only, start nothing).
set -eu

FROM="${SELFDRIVE_FROM:-__SELFDRIVE_FROM__}"
PAIR_URL="${SELFDRIVE_PAIR_URL:-__SELFDRIVE_PAIR_URL__}"
PAIR_CODE="${SELFDRIVE_PAIR_CODE:-__SELFDRIVE_PAIR_CODE__}"
PORT="${SELFDRIVE_PORT:-1881}"
NAME="${SELFDRIVE_NAME:-}"
NO_SERVICE="${SELFDRIVE_NO_SERVICE:-}"
# not served by a paired machine: the latest public release on GitHub
case "$FROM" in __* | "") FROM="https://github.com/badursun/SelfDrive/releases/latest/download" ;; esac
case "$PAIR_URL" in __*) PAIR_URL="" ;; esac
case "$PAIR_CODE" in __*) PAIR_CODE="" ;; esac

if [ -t 1 ]; then B="$(printf '\033[1m')"; D="$(printf '\033[2m')"; R="$(printf '\033[0m')"; else B=""; D=""; R=""; fi
say() { printf '%s▸ %s%s\n' "$B" "$*" "$R"; }
note() { printf '  %s%s%s\n' "$D" "$*" "$R"; }
die() { printf 'SelfDrive: %s\n' "$*" >&2; exit 1; }
# Messages: English, or Turkish when the shell's language is Turkish (LANG=tr_TR…).
case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in tr*) SD_TR=1 ;; *) SD_TR= ;; esac
L() { if [ -n "$SD_TR" ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
need() { command -v "$1" >/dev/null 2>&1 || die "$(L "'$1' is required but was not found" "'$1' gerekli ama bulunamadı")"; }

need curl
need tar
need uname
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; elif command -v shasum >/dev/null 2>&1; then SHA="shasum -a 256"; else die "$(L "sha256sum or shasum is required" "sha256sum ya da shasum gerekli")"; fi

# ---------- platform ----------
OS="$(uname -s)"
ARCH="$(uname -m)"
case "$OS-$ARCH" in
  Darwin-arm64) TARGET=darwin; NODEK=darwin_arm64 ;;
  Darwin-x86_64) TARGET=darwin; NODEK=darwin_x64 ;;
  Linux-x86_64 | Linux-amd64) TARGET=linux-x64; NODEK=linux_x64 ;;
  Linux-aarch64 | Linux-arm64) TARGET=linux-arm64; NODEK=linux_arm64 ;;
  *) die "$(L "this platform is not supported" "bu platform desteklenmiyor"): $OS $ARCH" ;;
esac
if [ "$OS" = Linux ] && ldd --version 2>&1 | grep -qi musl; then die "$(L "musl-based systems (Alpine) are not supported" "musl tabanlı sistemler (Alpine) desteklenmiyor")"; fi

# ---------- who runs it ----------
if [ "$(id -u)" = 0 ]; then
  [ "$OS" = Linux ] || die "$(L "On macOS run it as your own user, not as root" "macOS'ta root olarak değil, kendi kullanıcınla çalıştır")"
  RUN_USER=selfdrive
  if ! id selfdrive >/dev/null 2>&1; then
    say "$(L "Creating the system user selfdrive (agents never run as root)" "Sistem kullanıcısı oluşturuluyor: selfdrive (ajanlar root olarak çalışmasın)")"
    useradd --system --create-home --home-dir /var/lib/selfdrive --shell /bin/bash selfdrive
  fi
  HOME_DIR="$(getent passwd selfdrive | cut -d: -f6)"
  # the user's own home (CLIs write ~/.local, ~/.config, ~/.claude there), even if the folder existed before
  mkdir -p "$HOME_DIR" && chown selfdrive: "$HOME_DIR" && chmod 750 "$HOME_DIR"
  AS() { su -s /bin/sh selfdrive -c "$*"; }
else
  RUN_USER="$(id -un)"
  HOME_DIR="$HOME"
  AS() { sh -c "$*"; }
fi
SD_HOME="${SELFDRIVE_HOME:-$HOME_DIR/.selfdrive}"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT INT TERM

# ---------- manifest ----------
say "$(L "Reading release information" "Sürüm bilgisi alınıyor")"
curl -fsSL "$FROM/manifest.env" -o "$TMP/manifest.env" || die "$(L "could not get the manifest" "manifest alınamadı"): $FROM"
get() { grep "^$1=" "$TMP/manifest.env" | head -n 1 | cut -d= -f2-; }
# A user-chosen data folder becomes sed replacement text below; escape its metacharacters.
sedesc() { printf '%s' "$1" | sed -e 's/[\\&#]/\\&/g'; }
# A user-chosen machine name becomes JSON text in the pairing body; escape JSON string metacharacters.
jsonesc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
# Values placed in a generated shell command must survive as data, including single quotes.
shellquote() { printf "'"; printf '%s' "$1" | sed "s/'/'\\\\''/g"; printf "'"; }
# Values placed in the launchd plist are XML text: escape their metacharacters.
xmlesc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
VERSION="$(get VERSION)"
COMMIT="$(get COMMIT)"
NODE_VERSION="$(get NODE_VERSION)"
TK="$(printf '%s' "$TARGET" | tr - _)"
BUNDLE_FILE="$(get "BUNDLE_${TK}_FILE")"
BUNDLE_SHA="$(get "BUNDLE_${TK}_SHA")"
NODE_FILE="$(get "NODE_${NODEK}_FILE")"
NODE_URL="$(get "NODE_${NODEK}_URL")"
NODE_SHA="$(get "NODE_${NODEK}_SHA")"
[ -n "$VERSION" ] && [ -n "$BUNDLE_FILE" ] || die "$(L "this release has no $TARGET bundle" "bu sürümde $TARGET paketi yok")"
note "SelfDrive $VERSION ($COMMIT) · $TARGET · Node $NODE_VERSION"

check() { # file expected-sha
  got="$($SHA "$1" | cut -d' ' -f1)"
  [ "$got" = "$2" ] || die "$(L "checksum mismatch" "özet tutmuyor"): $(basename "$1") ($2 ≠ $got)"
}

# As root we write into a folder the service user owns (and its agents can change): never through a link they planted.
case "$SD_HOME" in /*) ;; *) die "$(L "the data folder must be an absolute path" "veri klasörü mutlak bir yol olmalı"): $SD_HOME" ;; esac
[ "$SD_HOME" != / ] || die "$(L "the data folder cannot be /" "veri klasörü / olamaz")"
if [ "$(id -u)" = 0 ]; then
  for p in "$SD_HOME" "$SD_HOME/runtime" "$SD_HOME/app" "$SD_HOME/bin" "$SD_HOME/install.env" "$SD_HOME/bin/selfdrive"; do
    [ -L "$p" ] && die "$(L "security: $p is a symlink; installation stopped. Check it, remove it and run again." "güvenlik: $p bir bağlantı (symlink); kurulum durduruldu. Kontrol edip sil, sonra yeniden çalıştır.")"
  done
fi
case "$VERSION$COMMIT$BUNDLE_FILE$NODE_VERSION" in *..* | */*) die "$(L "invalid manifest" "manifest geçersiz")" ;; esac
mkdir -p "$SD_HOME/runtime" "$SD_HOME/app" "$SD_HOME/bin"

# ---------- Node.js ----------
NODE_DIR="$SD_HOME/runtime/node-v$NODE_VERSION"
if [ -x "$NODE_DIR/bin/node" ]; then
  note "$(L "Node $NODE_VERSION already here" "Node $NODE_VERSION zaten var")"
else
  say "$(L "Downloading Node.js $NODE_VERSION (nodejs.org)" "Node.js $NODE_VERSION indiriliyor (nodejs.org)")"
  curl -fSL --progress-bar "$NODE_URL" -o "$TMP/$NODE_FILE"
  check "$TMP/$NODE_FILE" "$NODE_SHA"
  mkdir -p "$TMP/node"
  tar -xzf "$TMP/$NODE_FILE" -C "$TMP/node"
  rm -rf "$NODE_DIR"
  mv "$TMP/node/"node-v* "$NODE_DIR"
fi
ln -sfn "$NODE_DIR" "$SD_HOME/runtime/node"

# ---------- SelfDrive ----------
APP="$SD_HOME/app/$VERSION-$COMMIT"
say "$(L "Downloading SelfDrive $VERSION" "SelfDrive $VERSION indiriliyor")"
curl -fSL --progress-bar "$FROM/$BUNDLE_FILE" -o "$TMP/$BUNDLE_FILE"
check "$TMP/$BUNDLE_FILE" "$BUNDLE_SHA"
mkdir -p "$TMP/app"
tar -xzf "$TMP/$BUNDLE_FILE" -C "$TMP/app"
rm -rf "$APP"
mv "$TMP/app/selfdrive" "$APP"
PREV="$(readlink "$SD_HOME/app/current" 2>/dev/null || true)"
ln -sfn "$APP" "$SD_HOME/app/current"

# ---------- the selfdrive command ----------
# (new files, not writes through whatever is there now)
rm -f "$SD_HOME/install.env" "$SD_HOME/bin/selfdrive"
cat >"$SD_HOME/install.env" <<EOF
SD_HOME=$SD_HOME
PORT=$PORT
RUN_USER=$RUN_USER
OS=$OS
EOF
SD_HOME_SED="$(sedesc "$SD_HOME")"
SD_ENV_SED="$(sedesc "$SD_HOME/install.env")"
sed -e "s#__SD_HOME__#$SD_HOME_SED#" -e "s#__SD_ENV__#$SD_ENV_SED#" "$APP/scripts/selfdrive-cli.sh" >"$SD_HOME/bin/selfdrive"
chmod 755 "$SD_HOME/bin/selfdrive"
LINK=""
ROOT_ENV=""
if [ "$(id -u)" = 0 ] && [ -z "$NO_SERVICE" ]; then
  # The admin runs `sudo selfdrive …`: that copy and its settings belong to root, outside the service user's
  # folder; otherwise an agent could rewrite the command and get root the next time it is used.
  ROOT_ENV=/etc/selfdrive/install.env
  install -d -m 755 -o root -g root /usr/local/lib/selfdrive /etc/selfdrive
  sed -e "s#__SD_HOME__#$SD_HOME_SED#" -e "s#__SD_ENV__#$(sedesc "$ROOT_ENV")#" "$APP/scripts/selfdrive-cli.sh" >/usr/local/lib/selfdrive/selfdrive.new
  chown root:root /usr/local/lib/selfdrive/selfdrive.new && chmod 755 /usr/local/lib/selfdrive/selfdrive.new
  mv -f /usr/local/lib/selfdrive/selfdrive.new /usr/local/lib/selfdrive/selfdrive
  cp "$SD_HOME/install.env" "$ROOT_ENV.new" && chown root:root "$ROOT_ENV.new" && chmod 644 "$ROOT_ENV.new" && mv -f "$ROOT_ENV.new" "$ROOT_ENV"
  ln -sfn /usr/local/lib/selfdrive/selfdrive /usr/local/bin/selfdrive && LINK=/usr/local/bin/selfdrive
fi
# install only (SELFDRIVE_NO_SERVICE, e.g. a trial in a separate folder): no command on the PATH either
[ -n "$NO_SERVICE" ] || [ -n "$LINK" ] || for d in /usr/local/bin "$HOME_DIR/.local/bin"; do
  if [ -d "$d" ] && [ -w "$d" ]; then ln -sfn "$SD_HOME/bin/selfdrive" "$d/selfdrive" && LINK="$d/selfdrive" && break; fi
done

if [ "$(id -u)" = 0 ]; then chown -R selfdrive: "$SD_HOME"; fi

# ---------- service ----------
RUN_PATH="$SD_HOME/tools/bin:$SD_HOME/runtime/node/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
[ "$OS" = Darwin ] && RUN_PATH="$RUN_PATH:/opt/homebrew/bin:$HOME_DIR/.local/bin"
EXEC="$SD_HOME/runtime/node/bin/node $SD_HOME/app/current/node_modules/tsx/dist/cli.mjs $SD_HOME/app/current/server/index.ts"

up() { curl -fsS -m 2 "http://127.0.0.1:$PORT/api/auth/status" >/dev/null 2>&1; }
SERVICE=none
if [ -n "$NO_SERVICE" ]; then
  note "$(L "SELFDRIVE_NO_SERVICE: no service installed; to start: selfdrive start" "SELFDRIVE_NO_SERVICE: servis kurulmadı; başlatmak için: selfdrive start")"
elif [ "$OS" = Darwin ]; then
  SERVICE=launchd
  PLIST="$HOME_DIR/Library/LaunchAgents/dev.selfdrive.daemon.plist"
  launchctl bootout "gui/$(id -u)/dev.selfdrive.daemon" 2>/dev/null || true
  if up; then die "$(L "127.0.0.1:$PORT is in use (another SelfDrive may be running). Choose another port with SELFDRIVE_PORT." "127.0.0.1:$PORT kullanımda (başka bir SelfDrive çalışıyor olabilir). SELFDRIVE_PORT ile başka bir port ver.")"; fi
  mkdir -p "$(dirname "$PLIST")"
  SD_HOME_XML="$(xmlesc "$SD_HOME")"
  PORT_XML="$(xmlesc "$PORT")"
  RUN_PATH_XML="$(xmlesc "$RUN_PATH")"
  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>dev.selfdrive.daemon</string>
  <key>ProgramArguments</key><array>
    <string>$SD_HOME_XML/runtime/node/bin/node</string>
    <string>$SD_HOME_XML/app/current/node_modules/tsx/dist/cli.mjs</string>
    <string>$SD_HOME_XML/app/current/server/index.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$SD_HOME_XML/app/current</string>
  <key>EnvironmentVariables</key><dict>
    <key>NODE_ENV</key><string>production</string>
    <key>SELFDRIVE_HOME</key><string>$SD_HOME_XML</string>
    <key>SELFDRIVE_PORT</key><string>$PORT_XML</string>
    <key>PATH</key><string>$RUN_PATH_XML</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$SD_HOME_XML/daemon.log</string>
  <key>StandardErrorPath</key><string>$SD_HOME_XML/daemon.log</string>
</dict></plist>
EOF
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
elif command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  UNIT="[Unit]
Description=SelfDrive
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$SD_HOME/app/current
Environment=NODE_ENV=production
Environment=SELFDRIVE_HOME=$SD_HOME
Environment=SELFDRIVE_PORT=$PORT
Environment=HOME=$HOME_DIR
Environment=PATH=$RUN_PATH
ExecStart=$EXEC
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=60
"
  # a user service appends to the data folder's log; the system service logs to the journal (systemd opens an
  # append: file as root, and the service user could point that path anywhere)
  LOGS="StandardOutput=append:$SD_HOME/daemon.log
StandardError=append:$SD_HOME/daemon.log
"
  if [ "$(id -u)" = 0 ]; then
    SERVICE=systemd-system
    systemctl stop selfdrive 2>/dev/null || true
    if up; then die "$(L "127.0.0.1:$PORT is in use (another SelfDrive may be running). Stop it first or set SELFDRIVE_PORT." "127.0.0.1:$PORT kullanımda (başka bir SelfDrive çalışıyor olabilir). Önce onu durdur ya da SELFDRIVE_PORT ver.")"; fi
    printf '%s\nUser=selfdrive\nGroup=selfdrive\n\n[Install]\nWantedBy=multi-user.target\n' "$UNIT" >/etc/systemd/system/selfdrive.service
    systemctl daemon-reload
    systemctl enable --now selfdrive >/dev/null 2>&1
  else
    SERVICE=systemd-user
    systemctl --user stop selfdrive 2>/dev/null || true
    if up; then die "$(L "127.0.0.1:$PORT is in use (another SelfDrive may be running). Choose another port with SELFDRIVE_PORT." "127.0.0.1:$PORT kullanımda (başka bir SelfDrive çalışıyor olabilir). SELFDRIVE_PORT ile başka bir port ver.")"; fi
    mkdir -p "$HOME_DIR/.config/systemd/user"
    printf '%s%s\n[Install]\nWantedBy=default.target\n' "$UNIT" "$LOGS" >"$HOME_DIR/.config/systemd/user/selfdrive.service"
    systemctl --user daemon-reload
    systemctl --user enable --now selfdrive >/dev/null 2>&1
    loginctl enable-linger "$RUN_USER" 2>/dev/null || note "$(L "To keep it running after you log out, once:" "Oturum kapanınca da çalışması için bir kez:") sudo loginctl enable-linger $RUN_USER"
  fi
else
  SERVICE=none
  note "$(L "no systemd: starting SelfDrive in the background (it will not start again after a reboot)" "systemd yok: SelfDrive arka planda başlatılıyor (yeniden başlatmada kendiliğinden kalkmaz)")"
  if up; then die "$(L "127.0.0.1:$PORT is in use" "127.0.0.1:$PORT kullanımda")"; fi
  Q_HOME="$(shellquote "$SD_HOME")"
  Q_PORT="$(shellquote "$PORT")"
  Q_RUN_PATH="$(shellquote "$RUN_PATH")"
  Q_LOG="$(shellquote "$SD_HOME/daemon.log")"
  Q_NODE="$(shellquote "$SD_HOME/runtime/node/bin/node")"
  Q_TSX="$(shellquote "$SD_HOME/app/current/node_modules/tsx/dist/cli.mjs")"
  Q_ENTRY="$(shellquote "$SD_HOME/app/current/server/index.ts")"
  AS "cd $Q_HOME/app/current && NODE_ENV=production SELFDRIVE_HOME=$Q_HOME SELFDRIVE_PORT=$Q_PORT PATH=$Q_RUN_PATH nohup $Q_NODE $Q_TSX $Q_ENTRY >>$Q_LOG 2>&1 &"
fi
echo "SERVICE=$SERVICE" >>"$SD_HOME/install.env"
if [ "$(id -u)" = 0 ]; then chown selfdrive: "$SD_HOME/install.env"; fi
if [ -n "$ROOT_ENV" ]; then echo "SERVICE=$SERVICE" >>"$ROOT_ENV"; fi

# ---------- wait, then pair ----------
PAIRED=""
if [ -z "$NO_SERVICE" ]; then
  say "$(L "Starting SelfDrive" "SelfDrive başlatılıyor")"
  i=0
  until up; do
    i=$((i + 1))
    [ $i -gt 60 ] && die "$(L "SelfDrive did not come up within 60 seconds; log:" "SelfDrive 60 saniyede açılmadı; günlük:") $SD_HOME/daemon.log"
    sleep 1
  done
  # the previous version is kept for `selfdrive rollback`; older ones are removed
  for d in "$SD_HOME"/app/*; do
    [ -d "$d" ] && [ ! -L "$d" ] || continue
    [ "$d" = "$APP" ] || [ "$d" = "$PREV" ] || rm -rf "$d"
  done
  if [ -n "$PAIR_URL" ] && [ -n "$PAIR_CODE" ]; then
    say "$(L "Pairing with the machine this install came from" "Kurulumun geldiği makineyle eşleniyor")"
    i=0
    while [ ! -s "$SD_HOME/local-token" ] && [ $i -lt 20 ]; do i=$((i + 1)); sleep 1; done
    TOKEN="$(cat "$SD_HOME/local-token")"
    BODY="{\"url\":\"$PAIR_URL\",\"code\":\"$PAIR_CODE\"${NAME:+,\"name\":\"$(jsonesc "$NAME")\"}}"
    # no -f: on an error the body says why
    OUT="$(curl -sS -m 30 -X POST "http://127.0.0.1:$PORT/api/local/mesh/setup" -H "x-selfdrive-local: $TOKEN" -H 'content-type: application/json' -d "$BODY" 2>&1 || true)"
    PAIRED="$(printf '%s' "$OUT" | sed -n 's/.*"paired":"\([^"]*\)".*/\1/p')"
    if [ -z "$PAIRED" ]; then
      note "$(L "Pairing failed" "Eşleme olmadı"): $(printf '%s' "$OUT" | sed -n 's/.*"error":"\([^"]*\)".*/\1/p')"
      note "$(L "You can pair by hand in the Machines window." "Makineler penceresinden elle eşleyebilirsin.")"
    fi
  fi
fi

printf '\n%s✓ SelfDrive %s %s%s\n' "$B" "$VERSION" "$(L installed kuruldu)" "$R"
[ -n "$PAIRED" ] && note "$(L "Paired: $PAIRED — manage this machine from the machine switcher there." "Eşlendi: $PAIRED — bu makineyi oradaki makine seçiciden yönetebilirsin.")"
note "$(L Data Veriler): $SD_HOME   $(L Service Servis): $SERVICE   $(L User Kullanıcı): $RUN_USER"
note "$(L Command Komut): ${LINK:-$SD_HOME/bin/selfdrive} status | logs | restart | stop | update | rollback | uninstall"
SETUP_CODE="$(cat "$SD_HOME/setup-code" 2>/dev/null || true)"
if [ -n "$SETUP_CODE" ] && [ -z "$PAIRED" ]; then
  SETUP_URL="http://127.0.0.1:$PORT/#setup=$SETUP_CODE"
  note "$(L "To set your password, open on this machine:" "Parolanı belirlemek için bu makinede aç:") $SETUP_URL"
  note "$(L "(one-time; to see it again: selfdrive setup-link)" "(tek kullanımlık; yeniden görmek için: selfdrive setup-link)")"
  if [ "$OS" = Darwin ] && [ -z "$NO_SERVICE" ]; then open "$SETUP_URL" 2>/dev/null || true; fi
else
  note "$(L "Interface on this machine:" "Bu makinede arayüz:") http://127.0.0.1:$PORT"
fi
