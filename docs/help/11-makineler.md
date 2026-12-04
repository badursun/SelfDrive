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

SelfDrive olmayan bir makineye buradan tek komutla kurabilirsin: **Yeni makineye kur** → komutu yeni makinede çalıştır →
kurulum bitince kendiliğinden eşlenir. Adım adım anlatım: [Yeni makineye kurulum](12-yeni-makineye-kurulum.md).

## Makinede terminal

Makine seçici → **… terminal** (ya da projenin **⋯** menüsü → **Bu projede terminal**) ekrandaki makinede gerçek bir kabuk
açar; uzaktaki makinede de çalışır. Sunucuda terminal SelfDrive'ın çalıştığı kullanıcıyla açılır (kurulumda `selfdrive`,
root değil).

- Pencereyi kapatmak terminali kapatmaz: geri açınca aynı oturum, geçmişiyle gelir. Bir makinede en fazla 8 terminal.
- **Yeni terminal** ev klasöründe açar; **başka klasörde…** ile bir projenin klasöründe açabilirsin. "Bu projede terminal"
  o klasörde açık bir terminal varsa onu gösterir, yoksa yenisini açar.
- Listedeki **×** terminali kapatır (içinde çalışan işlem de sonlanır).
- SelfDrive o makinede yeniden başlarsa (ör. güncelleme) terminaller kapanır. Açık terminali olan makine **Güncelle** ile
  güncellenmez.

## Ajan araçları ve giriş

Makine seçici → **ajan araçları** penceresi, ekrandaki makinede Claude Code, Codex ve opencode'un kurulu olup olmadığını,
sürümünü ve giriş yapılıp yapılmadığını gösterir.

- **Kur / Güncelle / Kaldır:** Araç npm'den SelfDrive'ın kendi klasörüne (`~/.selfdrive/tools`) kurulur. Kurmadan önce
  paket npm'de sorgulanır: kullanımdan kaldırılmışsa kurulmaz, uzun süredir yayınlanmıyorsa uyarı verilir.
- **Giriş yap:** Aracın kendi giriş akışı o makinede gerçek bir terminalde açılır, sen tarayıcıda görürsün. Böylece başında
  olmadığın bir sunucuda da aboneliğini etkinleştirebilirsin. Codex cihaz koduyla giriş yapar (bağlantı + kod); Claude Code
  ve opencode bir bağlantı verir, onaylayınca kodu terminale yapıştırırsın. Giriş bilgileri o makinede kalır.

## Ortak proje: aynı proje iki makinede

Baştan sona örnek (kurulum, giriş, depo erişimi, bağlama, günlük akış): [İki makinede ortak proje](13-iki-makine-ortak-proje.md).

Aynı git deposu iki makinede de proje olarak açıksa ikisini bağlayabilirsin; örneğin Mac'te ve sunucuda aynı uygulama
üzerinde ayrı ajan ekipleri çalışır.

**Bağlamak:** projenin **⋯** menüsü → **Ortak proje…**. Pencere eşli makinelerde aynı depoyu (aynı uzak adres ya da aynı
ilk commit) kullanan projeleri listeler; **ana makineyi** seçip **Bağla**. Bağlı projede araç çubuğunda küçük bir rozet
görünür (ana makinede birleştirme simgesi, diğerinde dal simgesi).

**Kurallar:**
- Kod ortak **uzak depo (origin)** üzerinden akar.
- Ana olmayan makine yalnızca `sd/<makine>/<konu>` dallarında çalışır, dalını origin'e push eder; **main'e push edemez**
  (SelfDrive oraya bir git kancası koyar; zaten başka bir kanca varsa ona dokunmaz ve bunu bildirir).
- Ana makinenin yöneticisi bu dalları **denetçi onayından sonra** main'e birleştirir; çakışmada sana sorar.
- SelfDrive ana makinede birkaç dakikada bir origin'i çeker; yeni dal, yeni commit, birleştirme ve silme olaylarını
  yöneticiye bildirir.

**Posta kutusu:** İletişim sekmesinin üstünde **Bu makinede / Makineler arası** seçimi çıkar. Makineler arası görünümde:
- Solda **konular**: her konunun başlığı, son mesajı ve kimin yanıtını beklediği ("yanıt bekleniyor: burada" sarı).
  **Açık** ve **Arşiv** sekmeleri; arama hem başlıkta hem mesajlarda arar.
- Sağda seçili konunun **zaman akışı**: kim (makine + rol) kime yazdı, mesaj mı istek mi yanıt mı, git olayları.
- Altta yazma kutusu: **Kime** (diğer makinenin yöneticisi, yazılımcısı ya da denetçisi) ve **Yanıt / İstek**.
- Konu bitince **Kapat**: iki makinede de arşive geçer; tek tıkla geri açılır. Bir dalın olayları kendi konusunda toplanır,
  dal main'e birleşince konu kendiliğinden kapanır.

Diğer makine o an kapalıysa mesaj burada "gönderilmeyi bekliyor" olarak kalır ve makine açılınca kendiliğinden gönderilir.

Ajanlar da aynı kutuyu kullanır (`shared_mail_send`, `shared_mail_list`, `shared_mail_close`); diğer makineden gelen
istek, ilgili ajana başlığında konu ve kimden geldiği yazarak ulaşır.

## Güvenlik

- Kodu bilmeyen kimse eşleyemez; 5 hatalı denemede kod geçersiz olur.
- Eşleşen iki makine birbirine uzun, rastgele bir belirteçle bağlanır. Her makine kendi verdiği belirtecin yalnızca özetini (hash) saklar.
- Eşli bir makine seni tam yetkiyle yönetebilir (ajan başlatmak, mesaj göndermek dahil). Yalnızca kendi makinelerini eşle.
- Eşli bir makine senin makine listeni yönetemez: eşleme kodu üretemez, yeni makine ekleyemez.
- Tarayıcın hiçbir zaman başka makineye doğrudan bağlanmaz; istekler önünde oturduğun SelfDrive üzerinden gider. Giriş parolan makinede kalır.
- **Kaldır** iki tarafta da eşleşmeyi siler (karşı makine açıksa ona da bildirilir). Projelere dokunulmaz. O makineye
  "Git adresinden" ile verilmiş GitHub deploy key'leri de GitHub'dan silinir; hangi depolar olduğu onay penceresinde yazar.

## Bilinmesi gerekenler

- İki makinede SelfDrive sürümü aynı protokolde olmalı; uyumsuzsa eşleme sırasında söylenir.
- Bir projenin ajanlarını farklı makinelere dağıtmak (yönetici bir makinede, yazılımcı diğerinde) henüz yok; her proje tek makinede çalışır.

Sıradaki: [Yeni makineye kurulum](12-yeni-makineye-kurulum.md)
