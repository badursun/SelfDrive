# Başlarken

SelfDrive, bilgisayarındaki yapay zekâ kodlama araçlarını (Claude Code, Codex, opencode) bir proje ekibi gibi çalıştırır:

- **Yönetici** işi planlar, görevlere böler, yazılımcıya verir ve sonucu inceler. Onunla sohbet penceresinden konuşursun.
- **Yazılımcı** kodu gerçek bir terminalde yazar. İstersen terminale doğrudan sen de yazabilirsin.
- **Denetçi** (isteğe bağlı) "bitti" denen her işi bağımsız olarak doğrular.

Ajanlar ortak bir kanban panosu üzerinden çalışır, birbirini uyandırır ve sen yokken de ilerler.

## Kurulum

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

Tarayıcıda **bu bilgisayardan** `http://127.0.0.1:1881` adresini aç ve bir parola belirle. Sonraki girişler (tünel üzerinden
de) bu parolayla olur.

## Gerekenler

- Node.js 24+ ve pnpm
- En az bir ajan aracı kurulu ve hesabına giriş yapılmış olmalı: `claude`, `codex` ya da `opencode`

Sıradaki: [Abonelikler ve mevcut oturumlar](02-abonelik-ve-oturumlar.md)
