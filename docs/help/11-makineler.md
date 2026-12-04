# Makineler: birden fazla bilgisayar, tek ekran

Başka bilgisayarlarda da SelfDrive çalışıyorsa (ikinci bir Mac, bir Linux sunucu…) hepsini tek ekrandan yönetebilirsin. Her proje, kodunun bulunduğu makinede çalışır; ekran yalnızca hangi makineye baktığını değiştirir.

## Makine seçici

Projeler bölümünün üstünde **MAKİNE** satırı var. Tıklayınca eşli makineler listelenir; birini seçince tüm çalışma alanı (projeler, ajanlar, kanban, kullanım, sistem) o makineye geçer. Uzak bir makineye bakarken satır renklenir ve **UZAK** yazar; tarayıcı sekmesinin başlığında da makinenin adı görünür.

Uzak makineye ulaşılamazsa hem satırın altında hem ana alanın üstünde uyarı çıkar. Bağlantı gelince ekran kendiliğinden yenilenir; **Bu makineye dön** ile istediğin an geri dönersin.

## İki makineyi eşlemek

1. **İki makinede de** makine seçici → **Makine ekle ve yönet…** → **Makineler arası bağlantı**'yı aç. Kapalıyken hiçbir makine bağlanamaz.
2. Eklenecek makinede **Eşleme kodu oluştur**'a bas. 10 dakika geçerli, tek kullanımlık bir kod çıkar (ör. `K7M-Q3X`).
3. Diğer makinede **Makine ekle** bölümünden o makineyi bul, kodu yaz, **Eşle**.

Eşleme iki yönlüdür: iki makine de birbirini listede görür. Bir makineye diğerinden ulaşılamıyorsa (ör. internet adresi yok) eşleme tek yönlü olur ve pencere bunu söyler.

## Bağlantı yolu

| Yol | Ne zaman | Ne gerekir |
|---|---|---|
| **Tailscale** (önerilen) | Makineler aynı Tailscale hesabındaysa | Tailscale'in iki makinede de açık olması. **Ağdaki SelfDrive'ları bul** onları kendisi bulur. |
| **İnternet** | Tailscale kullanmayan bir makine | Bağlanılacak makinenin kendi tünelinle (ör. Cloudflare Tunnel) açılmış bir **https** adresi. O makinede **İnternet adresi** alanına yazılır. |

Tailscale yolunda SelfDrive yalnızca o makinenin Tailscale adresinde (`100.x.y.z:1881`) ayrı bir kapı açar; o kapıdan yalnızca makineler arası istekler geçer, internete hiçbir port açılmaz. İnternet yolunda düz `http` reddedilir.

## Yeni bir makineye SelfDrive kurmak

SelfDrive olmayan bir makineye (ör. Tailscale ağındaki bir Linux sunucu) tek komutla kurabilirsin:

1. Makineler penceresinde **Yeni makineye kur** → **Kurulum komutu oluştur**. 30 dakika geçerli bir komut çıkar:
   `curl -fsSL http://100.x.y.z:1881/mesh/install/… | sh`
2. Komutu yeni makinede bir terminalde çalıştır (Linux sunucuda `root` ile, Mac'te kendi kullanıcınla).
3. Bitince yeni makine bu makineyle kendiliğinden eşlenir ve listede görünür.

Kurucu ne yapar:

- Platformu tanır (macOS; Linux x64/arm64, glibc). SelfDrive paketini bu makineden, Node.js'i nodejs.org'dan indirir ve
  ikisinin özetini (SHA-256) sürüm bilgisindeki değerle karşılaştırır; tutmazsa durur.
- `~/.selfdrive` altına kurar; sistemdeki Node'a ve paketlere dokunmaz.
- Sistem servisi kurar (macOS'ta launchd, Linux'ta systemd): açılışta başlar, çökerse yeniden kalkar.
- Linux'ta `root` ile çalıştırılırsa ayrı bir **`selfdrive`** kullanıcısı oluşturur ve SelfDrive'ı onunla çalıştırır;
  ajanlar hiçbir zaman root olarak çalışmaz.
- `selfdrive` komutunu bırakır: `selfdrive status`, `logs`, `restart`, `stop`, `rollback` (önceki sürüme dön), `uninstall`.

Aynı komutu sonradan yeniden çalıştırmak SelfDrive'ı günceller; veriler, eşleşmeler ve kurulu ajan araçları korunur.

Kurulum komutu oluşturmak için bu makinede hazır bir **sürüm paketi** olmalı: SelfDrive klasöründe `pnpm release`
(Linux paketleri Docker ile derlenir).

## Ajan araçları ve giriş

Makine seçici → **ajan araçları** penceresi, ekrandaki makinede Claude Code, Codex ve opencode'un kurulu olup olmadığını,
sürümünü ve giriş yapılıp yapılmadığını gösterir.

- **Kur / Güncelle / Kaldır:** Araç npm'den SelfDrive'ın kendi klasörüne (`~/.selfdrive/tools`) kurulur. Kurmadan önce
  paket npm'de sorgulanır: kullanımdan kaldırılmışsa kurulmaz, uzun süredir yayınlanmıyorsa uyarı verilir.
- **Giriş yap:** Aracın kendi giriş akışı o makinede gerçek bir terminalde açılır, sen tarayıcıda görürsün. Böylece başında
  olmadığın bir sunucuda da aboneliğini etkinleştirebilirsin. Codex cihaz koduyla giriş yapar (bağlantı + kod); Claude Code
  ve opencode bir bağlantı verir, onaylayınca kodu terminale yapıştırırsın. Giriş bilgileri o makinede kalır.

## Güvenlik

- Kodu bilmeyen kimse eşleyemez; 5 hatalı denemede kod geçersiz olur.
- Eşleşen iki makine birbirine uzun, rastgele bir belirteçle bağlanır. Her makine kendi verdiği belirtecin yalnızca özetini (hash) saklar.
- Eşli bir makine seni tam yetkiyle yönetebilir (ajan başlatmak, mesaj göndermek dahil). Yalnızca kendi makinelerini eşle.
- Eşli bir makine senin makine listeni yönetemez: eşleme kodu üretemez, yeni makine ekleyemez.
- Tarayıcın hiçbir zaman başka makineye doğrudan bağlanmaz; istekler önünde oturduğun SelfDrive üzerinden gider. Giriş parolan makinede kalır.
- **Kaldır** iki tarafta da eşleşmeyi siler (karşı makine açıksa ona da bildirilir). Projelere dokunulmaz.

## Bilinmesi gerekenler

- İki makinede SelfDrive sürümü aynı protokolde olmalı; uyumsuzsa eşleme sırasında söylenir.
- Bir projenin ajanlarını farklı makinelere dağıtmak (yönetici bir makinede, yazılımcı diğerinde) henüz yok; her proje tek makinede çalışır.

Sıradaki: [Sorun giderme](12-sorun-giderme.md)
