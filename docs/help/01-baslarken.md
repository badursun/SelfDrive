# Başlarken

SelfDrive, bilgisayarındaki yapay zekâ kodlama araçlarını (Claude Code, Codex, opencode) bir proje ekibi gibi çalıştırır:

- **Yönetici** işi planlar, görevlere böler, yazılımcıya verir ve sonucu inceler. Onunla sohbet penceresinden konuşursun.
- **Yazılımcı** kodu gerçek bir terminalde yazar. İstersen terminale doğrudan sen de yazabilirsin.
- **Denetçi** (isteğe bağlı) "bitti" denen her işi bağımsız olarak doğrular.

Ajanlar ortak bir kanban panosu üzerinden çalışır, birbirini uyandırır ve sen yokken de ilerler.

## Kurulum

Tek satır (macOS ya da Linux; makinede başka bir şey gerekmez):

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

Kurucu platformuna uygun SelfDrive paketini ve resmi Node.js'i indirir, ikisinin özetini (SHA-256) doğrular,
`~/.selfdrive` altına kurar ve SelfDrive'ı servis olarak başlatır (macOS'ta launchd, Linux'ta systemd; açılışta kendiliğinden
kalkar). Linux'ta `root` ile çalıştırırsan ayrı bir `selfdrive` kullanıcısı oluşturur, SelfDrive o kullanıcıyla çalışır.
Aynı komutu sonra yeniden çalıştırmak SelfDrive'ı günceller; veriler korunur.

Sonra tarayıcıda **bu bilgisayardan** `http://127.0.0.1:1881` adresini aç ve bir parola belirle. Sonraki girişler (tünel
üzerinden de) bu parolayla olur.

Kurulumdan sonra terminalde: `selfdrive status`, `selfdrive logs`, `selfdrive restart`, `selfdrive rollback` (önceki sürüme
dön), `selfdrive uninstall` (kaldır; ayrıntı: [Yeni makineye kurulum → Kaldırma](12-yeni-makineye-kurulum.md)).

### Kaynaktan

Geliştirmek istersen ya da kurucuyu kullanmak istemezsen (Node.js 24+ ve pnpm gerekir):

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

## Gerekenler

- macOS ya da Linux (x64/arm64, glibc).
- En az bir ajan aracı ve hesabına giriş: `claude`, `codex` ya da `opencode`. Kurulu değilse SelfDrive'ın **ajan araçları**
  penceresinden kurup giriş yapabilirsin.

Sıradaki: [Abonelikler ve mevcut oturumlar](02-abonelik-ve-oturumlar.md)
