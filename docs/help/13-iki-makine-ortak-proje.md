# İki makinede ortak proje: adım adım

Örnek: kendi Mac'inde çalışan bir SelfDrive var; aynı projede ikinci bir ekibi (yönetici + yazılımcı + denetçi) bir Linux
sunucuda da çalıştırmak istiyorsun. Mac **ana makine** olacak: main'e yalnızca orada birleştirilir. Sunucu kendi dallarında
çalışır. İkisi de aynı GitHub deposunu kullanır.

## 1. Sunucuya SelfDrive kur

1. Mac'te ve sunucuda Tailscale açık ve aynı hesapta olsun.
2. Mac'te makine seçici → **Makine ekle ve yönet…** → **Makineler arası bağlantı**'yı aç.
3. Aynı pencerede **Yeni makineye kur** → **Kurulum komutu oluştur**. Çıkan komutu sunucuda `root` olarak çalıştır.
   Sonunda `Eşlendi: <Mac'in adı>` yazar; sunucu Mac'teki **Eşli makineler** listesine düşer.

Ayrıntı: [Yeni makineye kurulum](12-yeni-makineye-kurulum.md). Sonraki güncellemelerde komut gerekmez: Mac'te
`pnpm release` sonrası sunucunun satırında **Güncelle** çıkar.

## 2. Sunucuda ajan araçlarını kur ve giriş yap

Makine seçiciden sunucuya geç (ekran ona döner) → makine seçici → **<sunucu>: ajan araçları…**

1. Kullanacağın araçların yanındaki **Kur**'a bas (Claude Code, Codex, opencode). SelfDrive kendi klasörüne kurar.
2. Her aracın yanında **Giriş yap**. Terminal sunucuda açılır, sen tarayıcında görürsün; giriş bilgileri sunucuda kalır.

| Araç | Terminalde ne olur | Sen ne yaparsın |
|---|---|---|
| **Claude Code** | Bir `claude.ai/oauth/authorize…` bağlantısı ve `Paste code here if prompted >` satırı | Bağlantıyı kendi tarayıcında aç, Claude hesabınla onayla, verilen kodu terminale yapıştır, Enter |
| **Codex** | `https://auth.openai.com/codex/device` adresi ve 15 dakika geçerli bir kod | Adresi aç, ChatGPT hesabınla gir, kodu yaz; terminal kendiliğinden biter |
| **opencode** | Sağlayıcı listesi | Ok tuşlarıyla sağlayıcıyı seç, Enter; abonelikse çıkan bağlantıyı aç, API anahtarıysa yapıştır |

Giriş bitince araçlar penceresinde **Giriş yapılmış** yazar. Yapılmamış bir araç **Bana düşenler**'de (sol alttaki zil)
**Giriş yap** düğmesiyle görünür.

## 3. Depoyu sunucuda proje olarak aç (erişim kendiliğinden)

Ekran sunucudayken **Yeni proje** → **Git adresinden** → deponun adresini yapıştır (`git@github.com:kullanici/depo.git`
ya da `https://github.com/kullanici/depo`) → **Klonla ve ekle**.

Mac'inde GitHub CLI girişliyse (`gh auth status`; değilse bir kez `gh auth login`) pencerede **Erişim: otomatik** yazar ve
SelfDrive şunları kendisi yapar:

1. Sunucu bu depo için kendine ayrı bir SSH anahtarı üretir (yalnızca bu depoya erişir).
2. Mac, senin GitHub girişinle bu anahtarı depoya **yazma izinli deploy key** olarak ekler ("SelfDrive · <sunucu>").
3. Sunucu depoyu kendi proje klasörüne (`/var/lib/selfdrive/selfdrive-projects/<depo>`) klonlar; ajanlar dallarını buradan
   gönderebilir.

GitHub'a girmen, anahtar kopyalaman gerekmez. Projelendirme sihirbazı işaretliyse kapat: proje zaten Mac'te planlı.

- Depoda yönetici iznin olmalı (deploy key eklemek için).
- gh oturumunu kapatırsan (ya da gh'nin yetkisini kaldırırsan) gh'nin eklediği deploy key'ler GitHub'dan da silinir.
- **GitHub dışı depolar / gh yoksa:** aynı penceredeki **Bu makinenin SSH anahtarı** bölümünden anahtarı kopyala ve depoya
  kendin ekle (GitHub: Settings → Deploy keys → Add, "Allow write access"), sonra klonla.

## 4. İki projeyi bağla

Makine seçiciden **Mac'e dön** → Mac'teki projeyi aç → **⋯** → **Ortak proje…**

- **Diğer makinelerde aynı depo** bölümünde sunucudaki proje görünür (aynı uzak adres ya da aynı ilk commit).
- **Ana makine: bu makine**'yi seç → **Bağla**.

İki tarafın araç çubuğunda rozet çıkar. Sunucudaki ajanlar artık yalnızca `sd/<sunucu>/…` dallarında çalışır; main'e
push etmeleri bir git kancasıyla engellenir.

## 5. Günlük akış

- **İş vermek:** Sunucuda çalışacak işi, ekranı sunucuya çevirip oradaki yöneticiye yaz (ya da oradaki kanbana ekle).
  Sunucunun yazılımcısı görev başına bir `sd/<sunucu>/<konu>` dalı açar, commit'ler ve dalı gönderir.
- **Mac haberdar olur:** Mac birkaç dakikada bir depoyu çeker; yeni dal ve commit'ler Mac'in yöneticisine bildirilir ve
  İletişim → **Makineler arası**'nda o dalın konusuna düşer.
- **Birleştirme:** Mac'in yöneticisi dalı denetçiye inceletir; denetçi geçerse main'e birleştirir ve gönderir. Dal
  birleşince konu kendiliğinden kapanır, sunucunun yöneticisine "birleştirildi" iletilir. Çakışma olursa sana sorulur.
- **Konuşmak:** İki taraf İletişim → **Makineler arası**'nda konu açar (**İstek** karşı tarafın yanıtını bekler, sarı
  "yanıt bekleniyor: burada" görünür). Ajanlar da aynı kutuyu kullanır. Biten konuyu **Kapat**; **Arşiv**'den bulunur.
- **Takip:** Sol alttaki zil iki makinede seni bekleyen her şeyi tek yerde gösterir.

## İpucu: sunucuda elle bir şey yapmak

Sunucuda bir komut çalıştırman gerekirse (ör. `git status`, bir log'a bakmak) SSH'a gerek yok: ekran sunucudayken
projenin **⋯** menüsü → **Bu projede terminal**.

## Sorun olursa

- **Sunucu listede yok / ulaşılamıyor:** iki makinede Tailscale açık mı, sunucuda `selfdrive status`.
- **Klonlama "Depoya erişilemedi":** otomatik erişim çalışmadıysa (gh girişi yok, depoda yönetici değilsin) anahtarı elle ekle.
- **"deploy key eklemeye iznin yok":** depo başkasınınsa sahibinden yönetici izni ya da anahtarı eklemesini iste.
- **"Diğer makinelerde aynı depo" boş:** sunucuda depo proje olarak açılmamış, ya da iki taraf farklı depoya bakıyor.
- **Sunucunun yazılımcısı main'e push edemiyor:** beklenen davranış; dalını göndermesi yeterli.
- **Giriş yaptım ama araç hâlâ "giriş yapılmamış":** araçlar penceresini kapatıp aç (durum yeniden okunur).

Sıradaki: [Sorun giderme](14-sorun-giderme.md)
