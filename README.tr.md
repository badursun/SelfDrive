<p align="center">
  <img src="web/src/assets/self-drive-logo.png" alt="SelfDrive" width="360">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Türkçe</b> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a>
</p>

<p align="center">
  <b>Claude Code, Codex ve OpenCode'u otonom bir yapay zekâ geliştirme ekibi olarak çalıştırın.</b><br>
  Tek kanban panosunda yönetici, yazılımcı ve denetçi — gece gözetimsiz, makineleriniz arasında, kendi aboneliklerinizle.
</p>

<p align="center">
  <a href="https://github.com/badursun/SelfDrive/releases/latest"><img alt="Son sürüm" src="https://img.shields.io/github/v/release/badursun/SelfDrive"></a>
  <a href="LICENSE"><img alt="Lisans: Apache-2.0" src="https://img.shields.io/github/license/badursun/SelfDrive"></a>
  <img alt="macOS ve Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-informational">
</p>

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

SelfDrive, yapay zekâ kodlama ajanlarını kendi makinenizde küçük bir ekip olarak çalıştırır. Her proje için planlayan
ve gözden geçiren bir **yönetici**, kodu gerçek bir terminalde yazan bir **yazılımcı** ve isteğe bağlı olarak biten işi
kabul edilmeden önce doğrulayan bağımsız bir **denetçi** olur. Ortak bir kanban panosu kullanırlar, birbirlerini
uyandırırlar ve siz yokken de çalışmaya devam ederler. Her şeyi tarayıcıdan izler ve yönlendirirsiniz.

<p align="center">
  <img src="docs/assets/selfdrive-board.png" alt="SelfDrive: tek kanban panosu etrafında yönetici, yazılımcı ve denetçi" width="900">
</p>

Ajanlar zaten kullandığınız komut satırı araçlarıdır: [Claude Code](https://code.claude.com/docs),
[Codex](https://github.com/openai/codex), [opencode](https://opencode.ai) ya da Agent Client Protocol konuşan herhangi
bir araç. Her rol farklı bir araç kullanabilir; hepsi kendi aboneliğinizle çalışır.

**Diller:** arayüz, daemon mesajları, yerleşik kılavuz ve macOS menü çubuğu uygulaması English, Türkçe, Deutsch,
Español ve Русский dillerinde. Dil tarayıcınızı izler; Ayarlar → Görünüm'den ya da giriş ekranından değiştirebilirsiniz.
Ajanlar size seçtiğiniz dilde yazar.

## Özellikler

**Planlama ve pano**

- **Proje planlama sihirbazı**: ne istediğinizi anlatın, bir teknoloji yığını seçin (yöneticinin önerisi ya da
  kendiniz). Yönetici proje belgelerini yazar, fazları ve kabul kriterli görevleri panoya koyar, planın tutarlılığını
  kontrol eder. Siz inceler, değişiklik ister ve onaylarsınız; iş ancak o zaman başlar.
- **Her projede yönetici / yazılımcı / denetçi**; her birinin kendi aracı, modeli, düşünme seviyesi ve yetki düzeyi
  vardır. Yönetici sizinle tam Markdown destekli (tablo, bağlantı, görev listesi) bir sohbette konuşur; yazılımcı
  içine yazabildiğiniz gerçek bir terminalde çalışır.
- **Kanban panosu**: ajanlar MCP araçlarıyla okur ve yazar. Fazlar (görev başlıklarından `P01`, `P02`…), aynı anda
  yürüyen iş sınırı, `- [ ]` satırları olarak kabul kriterleri ve her hareketin geçmişi.
- **Onayını bekleyenler**: kenar çubuğunda, tüm projelerden yanıtınızı bekleyen her sorunun durduğu tek bir liste.
  Listeye yalnızca yönetici yazar: yazılımcı ve denetçi yöneticiye sorar; yönetici ya kendisi cevaplar ya da kararı
  ancak siz verebilecekseniz soruyu listeye ekler. Her soru yanıp sönen tek bir satırdır; tıklayın, cevabınızı yazın,
  gönderin. Saatler sonra verilen cevap da yöneticiye sorunun kendisi, gerekçesi ve ne kadar eski olduğuyla ulaşır.

**Güvenme, doğrula**

- **Güven değil, doğrulama**: SelfDrive bir görev sürerken neyin değiştiğini kaydeder, "bitti" kontrollerinizi çalıştırır
  ve (isteğe bağlı olarak) denetçiye işi kriter kriter kabul ya da reddettirir. Reddedilen iş bulgularla birlikte
  yazılımcıya döner.
- **Ajanların kendi tarayıcısı**: Claude ve Codex ajanları, arayüzleri metinsel kanıtla (erişilebilirlik ağacı, konsol,
  ağ) kontrol etmek için kendilerine ait başsız bir tarayıcı (tek kullanımlık profille Playwright MCP) alır. Sizin
  tarayıcınıza ya da ekranınıza hiç dokunmaz, ekranı olmayan sunucularda da çalışır. Ayarlar → Ajan tarayıcısı ile
  kapatılır.
- **Kapanan her görev için git kontrol noktası** (fark görünümü ve tek tıkla geri alma) ve olup biteni anlatan bir
  **sabah raporu**.

**Gözetimsiz çalışma**

- **Tam otomatik**: kalp atışları, pano fazdan faza kendiliğinden ilerler, otomatik uyandırma sigortası ve takılan
  komutları ile kritik bellek baskısını yakalayan bir bekçi. Ajanlar öylece durmaz: size ihtiyaç duyduklarında soru
  listenize, bildirime ve sabah raporuna düşer.
- **Canlı ilerleme**: her ajanın ne yaptığı; model cevabını hazırlarken işleyen bir saat, konuşmasını sıkıştırırken bir
  uyarı.
- **Kullanım sınırları**: Claude ve Codex oturum ve haftalık kullanımı canlı gösterilir; sınıra gelinince proje
  duraklar ve sıfırlanınca kendiliğinden devam eder.
- **Yedek ajanlar**: her rol için en fazla dört yedek. Geçici sağlayıcı hataları yeniden denenir; ardından, ya da bir
  kullanım sınırında veya oturum düştüğünde, sıradaki ajan bir devir notuyla işi alır; asıl ajan görevden sonra geri
  döner. Model seçici bağlam boyutunu, düşünme desteğini, liste fiyatını ve modelin aboneliğinizle mi token başına mı
  çalıştığını gösterir.
- **Duraklatma ve güvenli yeniden başlatma**: ajanlar o anki adımlarını güvenli bir noktaya getirir; SelfDrive yeniden
  başlar ve onları aynı oturumlarla geri getirir. Bir ajanın modeli ya da ayarları tur ortasında değişirse, değişiklik
  o tur biter bitmez uygulanır.

**Birden çok makine**

- **Hepsi tek ekranda**: başka bir bilgisayardaki SelfDrive'ı tek kullanımlık bir kodla eşleştirin (Tailscale üzerinden
  ya da kendi https tünelinizle internetten) ve kenar çubuğundan tüm çalışma alanını ona geçirin. Yeni bir makineye
  kendi makinenizden tek komutla kurun, tek tıkla güncelleyin, üzerinde terminal açın, ajan araçlarını orada kurup
  oturum açın (oturum açma o makinede çalışır, siz tarayıcınızda görürsünüz).
- **İki makinede tek proje**: aynı git deposunu iki makineye bağlayın ve birini ana makine seçin. Diğeri kendi
  dallarında çalışır ve main'e push edemez; ana makine denetçi onayından sonra birleştirir. Dal değişiklikleri izlenir,
  makineler konu bazlı bir posta kutusuyla (istekler, cevaplar, aranabilir arşiv) konuşur.
- **Projeyi başka makineye taşıma**: panosu (görev numaraları korunur), yorumları, geçmişi, kanıtları, sohbeti ve
  kontrol noktaları birlikte gider; ajanlar orada bir devir notuyla temiz başlar (yerel API, aşağıda).
- **Git URL'li projeler**: bir depoyu doğrudan makinenin proje klasörüne klonlayın; başka bir makine için SelfDrive,
  kendi `gh` oturumunuz üzerinden yalnızca o depoya yazma yetkili bir deploy key ayarlar.
- **Bana düşenler**: her makinede sizi bekleyen her şey için tek bir gelen kutusu (zil): sorular, duraklamalar,
  engellenen görevler, süresi dolmak üzere olan oturumlar.

**Ve**

- **Skill'ler**: paketle gelen, incelenmiş skill'ler (planlama, TDD, sistematik hata ayıklama, güvenlik incelemeleri,
  Semgrep/CodeQL, bir yönetim paneli tasarım sistemi ve daha fazlası, bkz. [skills/NOTICE.md](skills/NOTICE.md)) ve
  kendi skill'leriniz; yönetici önerir, siz onaylarsınız. **Proje belgeleri** `CLAUDE.md` / `AGENTS.md` içinden
  referanslanır.
- macOS **menü çubuğu uygulaması**: proje özeti, bildirim olarak uyarılar, duraklat/devam, güvenli yeniden başlatma ve
  başlat/durdur.

## Gereksinimler

- macOS ya da Linux (x64/arm64, glibc) — örneğin Tailscale ile eriştiğiniz bir sunucu. Menü çubuğu uygulaması ve uyku
  engelleme yalnızca macOS'ta.
- Oturum açılmış en az bir ajan aracı: `claude`, `codex` ya da `opencode` (SelfDrive sizin için kurabilir).
- Linux sunucuda ajan tarayıcısı için Chromium'un sistem kütüphaneleri bir kez, root olarak:
  `npx playwright install-deps chromium` (Chromium'un kendisi ilk kullanımda indirilir).
- Yalnızca kaynaktan kurulumda: Node.js 24 veya üstü ve pnpm; menü çubuğu uygulamasını derlemek için Xcode komut
  satırı araçları.

## Kurulum

En üstteki komut platformunuza uygun sürüm paketini ve resmî Node.js yapısını indirir, ikisini de sürüm manifestindeki
sha256 değerleriyle doğrular, `~/.selfdrive` altına kurar ve SelfDrive'ı bir servis olarak (launchd ya da systemd)
başlatır. Makinede başka bir şey gerekmez. Linux'ta root olarak çalıştırılırsa bir `selfdrive` kullanıcısı oluşturur ve
o kullanıcıyla çalışır. Sonunda tek kullanımlık bir bağlantı açar (sunucuda yazdırır):
`http://127.0.0.1:1881/#setup=ABCD-EFGH`. Bunu **o makinede** açın ve bir parola belirleyin. İçindeki kodu yalnızca
SelfDrive'ın çalıştığı hesap okuyabilir; böylece o makinedeki başka biri parolayı sizden önce belirleyemez.

Kurulumu `selfdrive` komutu yönetir:

| Komut | |
|---|---|
| `selfdrive status` / `logs` / `version` | durum, günlük, kurulu sürüm |
| `selfdrive start` / `stop` / `restart` | servis |
| `selfdrive update` / `rollback` | en yeni sürüm / bir önceki sürüme dönüş (kurulum komutunu yeniden çalıştırmak da günceller) |
| `selfdrive setup-link` | ilk kurulum bağlantısını yeniden gösterir |
| `selfdrive reset-password` | parola unutulduğunda ilk kuruluma döner |
| `selfdrive uninstall` | kaldırır (projelerinize dokunmaz) |

### Kaynaktan

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

`pnpm start` tek kullanımlık kurulum bağlantısını yazdırır: **aynı makinede** açın ve bir parola belirleyin. Sonraki
girişler, tünel üzerinden olanlar dahil, bu parolayla yapılır. Unuttuysanız: `node scripts/reset-password.mjs` yeni bir
bağlantı yazdırır.

Geliştirme için (otomatik yeniden yükleme, arayüz 5317 portunda): `pnpm dev`.

Menü çubuğu uygulaması (isteğe bağlı): `menubar/build.sh --install` derler ve `~/Applications/SelfDrive Menu.app`
uygulamasını açar.

### Kendi makinenizden başka bir makineye

**Makineler → Yeni makineye kur** tek satırlık bir komut verir
(`curl -fsSL http://<tailnet-ip>:1881/mesh/install/<token> | sh`, 30 dakika geçerli). Bunu yeni makinede çalıştırın:
sizin makinenizdeki sürümden kurar ve sonunda onunla eşleşir. Sonraki güncellemeler tek tıktır (o makinenin
satırında **Güncelle**).

## İlk proje

1. **Proje ekle**: bir klasör seçin ya da bir git URL'si yapıştırın. Projenin `CLAUDE.md` / `AGENTS.md` dosyaları
   okunur.
2. Her ajanın başlığında aracı, modeli ve yetkiyi seçin. Bypass modları komutları sormadan çalıştırır: yalnızca
   güvendiğiniz kodda kullanın.
3. **Başlat**'a basın, sonra yöneticiye ne yapılmasını istediğinizi söyleyin (ya da önce planı planlama sihirbazına
   yazdırın).
4. Ayrılırken **Tam otomatik**'i açın; pano ilerlemeye devam eder, size ihtiyaç duyulan her şey **Onayını
   bekleyenler** listesine, bildirime ve sabah raporuna düşer.

Ekran görüntülü, adım adım bir kılavuz uygulamanın içinde (sol alttaki kitap simgesi) ve
[docs/help](docs/help/01-baslarken.md) altında: [Türkçe](docs/help/01-baslarken.md) ·
[English](docs/help/en/01-baslarken.md) · [Deutsch](docs/help/de/01-baslarken.md) ·
[Español](docs/help/es/01-baslarken.md) · [Русский](docs/help/ru/01-baslarken.md).

## Veri ve yapılandırma

Tüm durum `~/.selfdrive/` altında durur: SQLite veritabanı, parola özeti, kendi skill'leriniz, günlükler. Projelerinize
ajanların yaptıkları dışında hiçbir şey yazılmaz; proje belgesi eklerseniz yalnızca `docs/agents/` ve `CLAUDE.md` /
`AGENTS.md` içinde işaretli bir blok.

| Değişken | Varsayılan | |
|---|---|---|
| `SELFDRIVE_PORT` | `1881` | HTTP portu |
| `SELFDRIVE_HOME` | `~/.selfdrive` | veri klasörü |

Özel ajan araçları kod yazmadan `~/.selfdrive/adapters.json` ile eklenebilir; bkz. [docs/guide.tr.md](docs/guide.tr.md).

**Yerel API** (aynı makinedeki betikler için; yalnızca loopback, token `~/.selfdrive/local-token` içinde, başlık
`x-selfdrive-local`): `GET /api/local/summary`, projeyi duraklat/devam ettir/çalıştır, `POST /api/local/safe-restart`,
`POST /api/local/projects/:id/agents/:role/message` ve proje taşıma için `GET /api/local/projects/:id/export` +
`POST /api/local/projects/import` (klasörün kendisini rsync ya da git ile kopyalayın).

## Güvenlik

- Daemon yalnızca `127.0.0.1` üzerinde dinler. Uzaktan erişim size kalmış (cloudflared ya da ngrok gibi bir tünel);
  parola, HttpOnly oturum çerezi ve aynı köken kontrolleri onu korur.
- Eşleştirilmiş makineler (isteğe bağlı, varsayılan olarak kapalı) Tailscale üzerinden, tailnet adresine bağlı ve
  yalnızca makineler arası yolları sunan ayrı bir dinleyiciyle ya da https ile konuşur. Her taraf yalnızca kendi
  verdiği token'ın özetini saklar; bir eş, diğer taraftaki makineleri ekleyip çıkaramaz.
- İlk parola yalnızca makinenin kendisinden, tek kullanımlık kurulum bağlantısıyla belirlenebilir.
- Yerel API yalnızca geçerli token'la gelen loopback isteklerini kabul eder; kontrol, istek gövdesi okunmadan yapılır.
- Bypass yetki modundaki bir ajan uzaktan bir kabuktur. Her tünelin önüne güçlü bir kimlik doğrulama koyun.

## Proje yapısı

```
server/      daemon: orkestratör, ajan adaptörleri, MCP sunucusu, bekçi, raporlar
web/         tarayıcı arayüzü (React + xterm.js)
menubar/     macOS menü çubuğu uygulaması (Swift)
i18n/        arayüz çevirileri (en, de, es, ru; kaynak metin Türkçe)
skills/      lisanslarıyla birlikte paketlenen skill'ler (skills/NOTICE.md)
agent-kit/   her ajana yüklenen SelfDrive skill'i
tests/       birim testleri (tests/unit) ve yedek ajanlarla uçtan uca testler (tests/e2e)
docs/        beş dilde kullanıcı kılavuzu (docs/help/), ekran görüntüleri
scripts/     kurulum, sürüm, parola sıfırlama, çeviri araçları
```

## Geliştirme

```bash
pnpm test         # birim testleri
pnpm test:e2e     # yedek ajanlarla gerçek daemon'lar, abonelik kullanmaz
pnpm typecheck
pnpm build
pnpm i18n:check   # tüm arayüz metinleri çevrilmiş mi
```

Çevirmenler için: `pnpm i18n:extract` yeni metinleri `i18n/locales/*.json` dosyalarına ekler, ardından
`node scripts/i18n-validate.mjs`.

Sürüm paketleri: `pnpm release` bunları commit edilmiş koddan `release/` altına derler (Linux paketleri için Docker
gerekir); `pnpm release:publish` en yenisini GitHub sürümü olarak yükler, kurulum komutu da onu kullanır.

## Lisans

Apache License 2.0 — bkz. [LICENSE](LICENSE). Kullanın, değiştirin, çatallayın, dağıtın; kopyalarda ve türev
çalışmalarda [NOTICE](NOTICE) dosyasını (ve içindeki atfı) koruyun. Paketle gelen skill'ler kendi lisanslarını korur
([skills/NOTICE.md](skills/NOTICE.md)).
