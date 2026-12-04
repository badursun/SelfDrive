# Yeni makineye kurulum

SelfDrive'ı başka bir bilgisayara ya da sunucuya, çalışan SelfDrive'ından tek komutla kurarsın. Kurulum bitince yeni
makine seninkiyle eşlenir ve makine seçicide görünür.

## Gerekenler

| Nerede | Ne |
|---|---|
| **Kaynak makine** (SelfDrive'ın çalıştığı) | Makineler arası bağlantı **açık**; Tailscale açık; bir sürüm paketi hazır (aşağıda). |
| **Yeni makine** | macOS ya da Linux (x64/arm64, glibc — Ubuntu, Debian, Fedora…). Aynı Tailscale hesabında ve açık. `curl` ve `tar`. |

Yeni makinede Node.js, derleyici ya da npm **gerekmez**; kurucu kendi Node'unu getirir. Alpine gibi musl tabanlı sistemler
desteklenmez.

## Adım adım

**1. Sürüm paketini hazırla (kaynak makinede, bir kez).** SelfDrive klasöründe:

```
pnpm release
```

Yalnızca commit edilmiş kodu alır; macOS, Linux x64 ve Linux arm64 için bağımlılıkları hazır paketler üretir (Linux
paketleri Docker ile derlenir, birkaç dakika sürer). SelfDrive'ı güncelledikçe yeniden çalıştır.

**2. Kurulum komutunu al.** Makine seçici → **Makine ekle ve yönet…** → **Yeni makineye kur** → **Kurulum komutu oluştur**.
Şuna benzer bir komut çıkar (30 dakika geçerli):

```
curl -fsSL http://100.x.y.z:1881/mesh/install/… | sh
```

Başında olmadığın, parolası olmayan bir makinedeysen aynı komutu terminalde `selfdrive invite` da verir.

**3. Komutu yeni makinede çalıştır.**

- **Linux sunucu:** `root` olarak (`sudo -i` ya da root ile SSH). Kurucu `selfdrive` adında bir sistem kullanıcısı oluşturur
  ve SelfDrive'ı onunla çalıştırır; ajanlar **hiçbir zaman root olarak çalışmaz**. Veriler `/var/lib/selfdrive/.selfdrive`.
- **Mac ya da kendi Linux hesabın:** kendi kullanıcınla (root değil). Veriler `~/.selfdrive`.

Kurucu sırasıyla şunları yapar ve her adımı ekrana yazar:

1. Platformu tanır, sürüm bilgisini alır.
2. Node.js'i nodejs.org'dan, SelfDrive paketini kaynak makineden indirir; ikisinin **SHA-256 özetini** sürüm bilgisindeki
   değerle karşılaştırır. Tutmazsa hiçbir şey kurmadan durur.
3. Kurar, servis olarak başlatır (macOS: launchd, Linux: systemd). Açılışta kendiliğinden başlar, çökerse yeniden kalkar.
4. Makineler arası bağlantıyı açar ve kaynak makineyle **eşlenir**.

Son satırda `✓ SelfDrive … kuruldu` ve `Eşlendi: …` yazar.

**4. Yeni makineyi kullanmaya başla.** Kaynak makinede makine seçiciden yeni makineyi seç; ekran ona geçer. Yeni makineye
ayrıca parola koymana gerek yok: onu kaynak makineden, eşleme üzerinden yönetirsin. İstersen sonra o makinenin kendi
parolasını `selfdrive setup-link` ile verilen tek kullanımlık bağlantıdan belirleyebilirsin; kodu yalnızca SelfDrive'ın
çalıştığı hesap okuyabildiği için o makinedeki başka biri senden önce parola koyamaz.

- **Ajan araçları:** makine seçici → **… ajan araçları**. Claude Code, Codex ya da opencode'u oradan kur.
- **Giriş yap:** aynı pencerede **Giriş yap**; aracın giriş akışı o makinede açılır, sen tarayıcında görürsün. Aboneliğini
  böyle etkinleştirirsin; giriş bilgileri o makinede kalır.
- **Proje:** her proje kodunun bulunduğu makinede çalışır. Yeni proje penceresi o makinenin klasörlerini gösterir ve
  **Proje klasörü**'nden başlar: `~/Developer/projects` varsa o, yoksa `~/selfdrive-projects` (Linux sunucuda
  `/var/lib/selfdrive/selfdrive-projects`). Klasör seçmeden yalnızca ad yazarsan proje bu klasörde kendi alt klasörüyle
  oluşturulur.

## Yeni makinede komutlar

| Komut | Ne yapar |
|---|---|
| `selfdrive status` | sürüm, servis, çalışıyor mu |
| `selfdrive logs` | günlüğü izler |
| `selfdrive restart` / `stop` / `start` | servisi yönetir |
| `selfdrive pair-code` | bu makine için 10 dakikalık eşleme kodu (başka bir makineden eklemek için) |
| `selfdrive invite` | bu makineden başka bir makineye kurulum komutu |
| `selfdrive setup-link` | ilk parola için tek kullanımlık bağlantıyı yeniden gösterir |
| `selfdrive reset-password` | parolayı siler, herkesin oturumunu kapatır, yeni parola için bağlantı verir |
| `selfdrive rollback` | önceki sürüme döner |
| `selfdrive uninstall` | servisi ve programı kaldırır (veriler kalır) |

## Kaldırma

O makinede bir terminalde (Linux'ta `root` ile ya da `sudo`):

```
selfdrive uninstall
```

Servisi durdurup kaldırır, programı ve kendi Node.js'ini siler. **Veriler kalır** (projeler, eşleşmeler, ajan araçları ve
girişleri): `~/.selfdrive` (Linux sunucuda `/var/lib/selfdrive/.selfdrive`). Onları da silmek istersen komutun sonunda
yazdığı `rm -rf …` satırını çalıştır. Linux'ta kurucunun oluşturduğu kullanıcı da kalır; tamamen silmek için
`sudo userdel -r selfdrive` (ev klasörü, içindeki projeler ve SSH anahtarlarıyla birlikte gider).

Makineyi diğer makinelerin listesinden de çıkar: ana makinede Makineler → o makinenin satırında **çöp kutusu**. Ona
SelfDrive üzerinden verilmiş GitHub deploy key'leri de bu sırada GitHub'dan silinir (onay penceresinde hangi depolar
olduğu yazar).

## Güncelleme

Kaynak makinede `pnpm release` ile yeni paketi hazırla. Makineler penceresinde, farklı sürüm çalıştıran eşli makinenin
satırında **Güncelle** çıkar: basınca o makine paketi indirir, özetini doğrular, yeni sürüme geçip yeniden başlar ve satır
yeni sürümle güncellenir. Çalışan ajanı olan makine güncellenmez (önce projeyi duraklat). Node sürümü değişen bir pakette
kurulum komutunu makinede yeniden çalıştır. Veriler, eşleşmeler, kurulu ajan araçları ve girişler korunur; bir önceki
sürüm `selfdrive rollback` için saklanır.

## Sorun olursa

- **"özet tutmuyor"**: indirilen dosya bozuk ya da değiştirilmiş. Kurulum yapılmadı; yeniden dene, sürerse kaynak
  makinede `pnpm release`'i yeniden çalıştır.
- **"bu kurulum bağlantısı geçersiz ya da süresi dolmuş"**: 30 dakika geçti; yeni komut al.
- **"127.0.0.1:1881 kullanımda"**: o makinede zaten bir SelfDrive (ya da başka bir şey) bu portu kullanıyor.
  Güncelliyorsan kurucu kendi servisini durdurur; değilse `SELFDRIVE_PORT=1882` ile başka port ver.
- **Eşleme olmadı**: kurulum yine de tamamdır. Makineler penceresinden elle eşle; yeni makinede kodu
  `selfdrive pair-code` verir.
- **Ayrıntı**: `selfdrive logs` (macOS ve kullanıcı kurulumunda `~/.selfdrive/daemon.log`; root ile kurulan Linux sunucuda sistem günlüğü: `sudo journalctl -u selfdrive`).

Sıradaki: [İki makinede ortak proje](13-iki-makine-ortak-proje.md)
