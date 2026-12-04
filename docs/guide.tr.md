# SelfDrive — kullanım kılavuzu (Türkçe)

Her proje için bir **yönetici** ve bir **yazılımcı** CLI ajanını tarayıcıdan süren yerel sistem.
Yönetici ile chat'ten konuşursun; yazılımcı gerçek bir terminalde çalışır. Biri işini bitirince
diğerini uyandırır; kanban, heartbeat ve tetikleyicilerle iş kendi kendine ilerler.

## Çalıştırma

```bash
pnpm install
pnpm dev          # daemon (127.0.0.1:1881) + arayüz (127.0.0.1:5317)
```

İlk açılışta, **bu bilgisayardan** kurulumun verdiği tek kullanımlık bağlantıyla (`http://127.0.0.1:1881/#kurulum=…`) bir parola belirlersin. Sonraki girişler
(tünel üzerinden dahil) bu parolayla olur. Oturum çerezi 30 gün geçerlidir; ⚙ Ayarlar'dan parola değiştirilir/çıkış yapılır.
Parolayı unutursan: `selfdrive reset-password` (kaynaktan: `node scripts/reset-password.mjs`); yazdığı tek kullanımlık bağlantıyla yenisini belirle.

Veri: `~/.selfdrive/` (SQLite, erişim anahtarı, özel adapter tanımları). `SELFDRIVE_HOME` / `SELFDRIVE_PORT` ile değişir.

> Daemon'u başka bir ajan oturumunun içinden (ör. Claude Code terminali) başlatmak sorun değil:
> alt ajanlara o oturumun işaret değişkenleri aktarılmaz (`server/env.ts`).

## Nasıl çalışır

```
Tarayıcı (VS Code tarzı: React + xterm.js) ⇄ WebSocket/REST ⇄ daemon (Node/TS, 127.0.0.1)
  ├ orchestrator   kalıcı mesaj kutusu, uyandırma, heartbeat, tam otomatik sürüş, sigorta, devam et/durdur
  ├ adapter'lar    claude · codex · opencode · ~/.selfdrive/adapters.json (ACP / terminal)
  ├ MCP sunucusu   /mcp/<ajan-anahtarı>   (iki ajana da enjekte edilir; araç listesi tek kaynaktan)
  ├ hook ucu       /hook/<ajan-anahtarı>/<olay>  (Claude hook'ları, Codex notify; izin isteklerine cevap döner)
  └ caffeinate     macOS uyku engeli
```

| Rol | Görünüm | Claude | Codex | opencode / diğer |
|---|---|---|---|---|
| Yönetici | chat | `claude -p` stream-json + hook'lar | `codex app-server` (JSON-RPC) | ACP |
| Yazılımcı | terminal | TUI + hook'lar + statusline | TUI + `notify` | TUI, sessizlikle bitiş |

ACP, chat rolünde opencode ve sonradan eklenen ajanlar için kullanılır. Claude ve Codex'te native protokoller
ACP'nin vermediği şeyleri verir (steer, subagent olayları, izin hook'u, token kullanımı).

**Ajanların farkındalığı**
- Her ajan başlarken: rol sistem promptu (araç listesiyle), `selfdrive` skill'i (Claude: `--plugin-dir` ile
  `selfdrive:selfdrive`; Codex: ilk turda skill girdisi; ACP: ilk mesajda), MCP sunucu talimatları.
  Hepsi arayüzde 🤖 Ajanlar panelinde görünür; rol başına "ek talimat" eklenebilir.
- **Mesaj kutusu kalıcıdır** (SQLite). Her mesaj alıcıya *kullanıcı turu* olarak, `[SelfDrive · from … · kind …]`
  başlığıyla teslim edilir (hook ile enjekte edilen bağlamı Claude güvenilmez sayıyor, bu yüzden kullanılmıyor).
  Meşgul ajana `note`/`answer` gibi mesajlar çalışan tura eklenir (steer); `task`/`request` tur bitince gider.
  Daemon kapansa bile bekleyen mesajlar kaybolmaz. İletişim paneli her mesajın durumunu gösterir.
- İki rol de kanban'ı okur/yazar/yorumlar; yazılımcı bulduğu işleri backlog'a ekleyebilir, "done" dediği iş review'a düşer.

**MCP araçları** — ortak: `selfdrive_guide`, `project_status`, `kanban_list/get/create/update/comment`, `send_message`,
`btw`, `messages`, `subagents_list`, `subagent_transcript`. Yönetici: `dispatch_task`, `answer_developer`, `kanban_delete`,
`developer_control`, `set_heartbeat`, `trigger_add/list/remove`. Yazılımcı: `report`, `ask_manager`.

**Subagent'lar** — Claude'da `PreToolUse(Agent)`/`SubagentStart`/`PostToolUse`/`SubagentStop` hook'ları, Codex'te
`subAgentActivity` öğeleri ile izlenir. Arayüzde canlı transcript, araç sayısı ve sonuç; diğer ajana başlangıç ve bitişte not düşülür.
Arka planda subagent çalışırken Claude turu "bitmiş" sayılmaz.

**Onaylar** — Claude'un izin istekleri (`PermissionRequest` hook'u, iki rolde de), Codex ve ACP onayları, terminalin
başlangıç diyalogları (klasör güveni, bypass onayı; ekran headless xterm ile okunur) arayüzde kart olarak gelir.

**Tam otomatik mod** (proje başına) — tüm onaylar ve diyaloglar otomatik geçilir; ajanlar boşta kalıp board'da iş
varsa yönetici heartbeat'i beklemeden uyandırılır (değişiklik olmadan 3 dürtmeden sonra durur). Sigorta `0` = sınırsız.
Geceye bırakırken: ⚙ Genel ayarlar → uyku engeli, Mac prizde ve kapak açık.

**Devam et / Durdur** — tek tuşla iki ajan kayıtlı oturumlarıyla (`--resume`, `thread/resume`, `session/load`) açılır,
bekleyen mesajlar teslim edilir, yönetici kaldığı yerden devam etmesi için bilgilendirilir. İsteğe bağlı: daemon açılınca otomatik devam.

## Skill kütüphanesi

`skills/` klasöründe SelfDrive ile birlikte gelen, kaynakları ve lisansları doğrulanmış skill'ler var (kaynaklar ve commit'ler:
`skills/NOTICE.md`): OpenAI (security-best-practices, security-threat-model), Trail of Bits (differential-review,
variant-analysis, supply-chain-risk-auditor, sharp-edges, static-analysis), Superpowers (verification-before-completion,
test-driven-development), wshobson (nodejs-backend-patterns).

- Proje başına sağ çubuktaki **Skill'ler** panelinden aç/kapa; tıklayınca oku/düzenle.
- Claude ajanları ve alt ajanları açık skill'leri yerel skill olarak görür (`selfdrive-skills:<ad>`, projeye özel plugin);
  diğer ajanlar `skills_list` / `skill_read` MCP araçlarıyla okur.
- **Belgeler (sağ çubuk):** ajanların okuması gereken ek belgeler (skill matrisi, ek protokol, API sözleşmesi…). Projede
  `docs/agents/` altında durur, listesi `docs/agents/index.json`. SelfDrive `CLAUDE.md` / `AGENTS.md` içine işaretli bir blok
  yazar (yalnızca o bloğu yönetir): Claude, Codex ve opencode SelfDrive dışında da görür; commit edilince ekip de görür.
  Yalnız `AGENTS.md` varsa ya da hiçbiri yoksa, Claude için `@AGENTS.md` içe aktaran bir `CLAUDE.md` oluşturulur.
- **Kendi skill'lerin:** paneldeki ＋ ile GitHub bağlantısından (tek skill ya da birkaç skill içeren klasör) ya da sıfırdan
  eklenir. GitHub'dan eklerken SelfDrive depoyu indirir (kod çalıştırmaz), her skill'i güvenlik taramasından geçirir
  (prompt injection, `curl | sh`, veri toplama servisleri, gizli anahtar dosyaları, gizli Unicode…) ve lisansı, betikleri,
  bağlantıları gösterir; sen seçmeden eklenmez. Kaynak commit'e sabitlenir. Eklediklerin silinebilir, hazır gelenler silinmez.
  Eklediğin skill'ler ve hazır skill'lerde yaptığın düzenlemeler repoda değil `~/.selfdrive/skills/` altında durur.
- Her skill'in "Kullanım kuralları" (rol başına ne zaman, zorunlu mu, öncelik) görüntüleyiciden düzenlenir.
- `skills/catalog.json` hazır skill'ler için hangi rolün ne zaman kullanacağını tanımlar; bu kural ajanın sistem promptuna yazılır
  ("MANDATORY" olanlar zorunludur). Yeni projelerde verification-before-completion ve test-driven-development varsayılan açık.

## Yeni bir ajan uygulaması eklemek

Kod yazmadan, `~/.selfdrive/adapters.json`:

```json
[
  {
    "id": "gemini",
    "name": "Gemini CLI",
    "acp": { "command": "gemini", "args": ["--experimental-acp"] },
    "terminal": { "command": "gemini", "args": ["-m", "{model}"], "quietMs": 8000 },
    "models": ["gemini-3-pro"],
    "permissions": [{ "id": "default", "label": "Default" }]
  }
]
```

ACP konuşan her ajan chat rolünde tam entegre çalışır (HTTP MCP destekliyorsa SelfDrive araçlarıyla).
Daha sıkı entegrasyon (hook'lar, model listesi) için `server/adapters/registry.ts` içine bir `AdapterDef` ekle.

## Güvenlik

- Daemon yalnızca `127.0.0.1`'e bağlanır; dışarıdan erişim bir tünel (cloudflared, ngrok…) ile olur.
- Tek parola (scrypt), HttpOnly + SameSite=Strict oturum çerezi, aynı köken kontrolü ve API'de özel başlık (CSRF).
  İlk parola yalnızca yerel istekle (proxy başlığı yok) ve kurulumun verdiği tek kullanımlık kodla belirlenebilir. Hatalı girişler
  IP başına yavaşlatılır; farklı adreslerden toplu denemede girişler herkese 10 dakika kapanır ve Bana düşenler'de görünür.
- Bypass modundaki bir ajan uzak kabuk demektir: tünel açarken güçlü parola kullan; mümkünse tünelin önüne
  Cloudflare Access gibi ikinci bir kapı koy.
- Hook ve MCP uçları her ajan için daemon başına üretilen gizli anahtarla korunur.
- ACP ajanlarının dosya okuma/yazma istekleri proje klasörüyle sınırlıdır.

## Menü çubuğu uygulaması (macOS)

`menubar/build.sh --install` → `~/Applications/SelfDrive Menu.app` (Dock'ta görünmez, saatin yanında simge).

- Simge: uyarı varsa ⚠︎ ve sayısı, ajan çalışıyorsa dolu direksiyon, duraklatılmışsa ⏸, SelfDrive kapalıysa soluk.
- Menü: sistem özeti, her proje için durum / açık iş / uyarılar; alt menüde ajanların ne yaptığı, görev sayıları,
  Tarayıcıda aç, Duraklat / Devam et, Ajanları kapat / Aç. Altta SelfDrive'ı durdur (15 sn'de kapanmazsa zorla kapatma
  önerir) ya da kapalıysa Başlat; Bildirimler ve Girişte başlat anahtarları.
- Bildirimler: bir ajan seni beklediğinde, proje duraklatıldığında, SelfDrive beklenmedik kapandığında. Tıklayınca o
  proje tarayıcıda açılır (`/?project=<id>`).
- Yalnızca `/api/local` ile konuşur: sadece bu Mac'ten (loopback, proxy başlığı yok, Origin yok) ve her başlangıçta
  değişen `~/.selfdrive/local-token` (0600) ile. Parolalı API'ye erişimi yoktur. Yeniden başlatmak için gereken komut
  `~/.selfdrive/daemon.json` içinde durur (sunucu her açılışta yazar).

## Gece çalışması için

- **Duraklat / Güvenli yeniden başlat:** ajanlar adımlarını güvenli noktada bitirir; güncellemeden sonra aynı oturumlarla
  kaldıkları yerden devam ederler (Ayarlar > Sistem, menü çubuğu).
- **Kullanım ve limitler:** KULLANIM (SİSTEM'in üstünde) yapay zekâ başına 5 saatlik / haftalık pencereler ve Claude
  oturumunun bitiş tarihi. Limit dolunca proje duraklar, sıfırlanınca kendiliğinden devam eder.
- **Bekçi:** sağ çubuğun altındaki küçük karakter. Uzun süren komutları sorar / sana bildirir / (tam otomatikte) keser,
  bellek baskısı kritikse projeleri duraklatır.
- **Sabah raporu:** her gün belirlenen saatte (ve istenen aralık için GEÇMİŞ > Rapor) bitenler, geri dönenler, engelliler,
  senden beklenen kararlar, olaylar, commit'ler, faz ilerlemesi.
- **Pano disiplini:** WIP sınırı (varsayılan 1), 3 kez geri dönen görev bölünür, fazlar (görev başlığındaki P01, P02…)
  izlenir; mevcut faz bitince yönetici sana sorar (ya da ayara göre kendisi geçer).
- **Kontrol noktaları:** biten her görevin git kaydı (commit'ler, değişen satırlar, `refs/selfdrive/task-<id>`), fark
  görüntüleme ve tek tıkla `git revert`.
