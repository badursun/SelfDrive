# Özellik rehberi

Her özellik için kısaca: ne işe yarar, nerede bulunur, nasıl kullanılır.

## Ajanların birlikte çalışması

### Otopilot
- **Ne işe yarar:** Ajanların birbirini kendiliğinden uyandırması. Yazılımcı raporunu verince yönetici uyanır, inceler ve
  sıradaki işi verir.
- **Nerede:** Araç çubuğunda pusula simgesi.
- **Kapalıyken:** Ajanlar arası mesajlar sırada bekler; yöneticiyi sen yazarak ya da **Uyandır** ile çalıştırırsın.

Yöneticiye "dur", "ara verelim" dersen projeyi kendisi **duraklatır** (`project_pause`): ajanlar adımlarını güvenli bir
noktada bitirip durur; bir süre verirsen o süre sonunda kendiliğinden devam eder.

### Heartbeat
- **Ne işe yarar:** Yöneticiyi belirli aralıklarla uyandırır; panoyu kontrol eder, takılan bir şey varsa ilerletir.
- **Nerede:** Araç çubuğunda kalp simgesi (ör. `10dk`). 5, 10, 15, 30, 60 dakika ya da kapalı.
- **Ne zaman çalışır:** Yalnızca otopilot açıkken, yönetici çalışıyorken ve boştayken. Kapalı bir ajanı kendi başına başlatmaz.

### Sigorta
- **Ne işe yarar:** Sen bir şey yazmadan yapılabilecek otomatik uyandırma sayısını sınırlar. Ajanların sonsuz bir döngüye
  girip aboneliğini tüketmesini önler.
- **Nerede:** Kalp simgesine tıklayınca açılan pencerenin altında.
- **Dolunca:** Otopilot kapanır ve bir uyarı penceresi açılır: **Devam et** (sayaç sıfırlanır), **Sınırı kaldır ve devam et**
  ya da **Durmaya devam etsin**.
- **Gece için:** Sınırı yükselt ya da 0 (sınırsız) yap; Bekçi ve limit takibi uzun döngüleri ayrıca yakalar.

### Tam otomatik
- **Ne işe yarar:** Sen yokken pano bitene kadar ilerlemek.
- **Nerede:** Araç çubuğunda şimşek simgesi.
- **Neler değişir:** İzin istekleri otomatik onaylanır; iki ajan da boşta kalıp panoda iş varsa yönetici dürtülür; bir faz
  bitince **Faz geçişi** ayarına göre sana sorulur ya da sıradaki faza geçilir; üç dürtmede ilerleme olmazsa sana sorulur.

### Tetikleyiciler
- **Ne işe yarar:** "Şu olunca şu ajana şunu söyle" kuralları.
- **Nerede:** Alt paneldeki **TETİKLEYİCİLER** sekmesi.
- **Olaylar:** Yazılımcı turu bitirince, rapor verince, soru sorunca; yönetici turu bitirince; görev durumu değişince; her
  heartbeat'te; context sıkıştırılınca.
- **Örnek:** "Yazılımcı rapor verince, yöneticiye: `Raporu kontrol et, testlerin çıktısını iste`".
- İsteğe bağlı bir eşleşme (regex) ile yalnızca belirli metinlerde çalışır. Yalnızca otopilot açıkken çalışır. Yönetici de
  kendi kurallarını ekleyebilir.

### Ajanlar arası mesajlar
- **Ne işe yarar:** Yönetici ve yazılımcının yazışması: görev, soru, cevap, not.
- **Nerede:** Alt paneldeki **İLETİŞİM** sekmesi.
- **Not (btw):** İşi durdurmadan iletilen yan bilgi. Ajan meşgulse turunun içine katılır, boştaysa bir sonraki turda okunur.
- Sen de bir ajana sohbet kutusundan yazabilirsin. Mesajın meşgul ajana sıraya alınır.

### Alt ajanlar
- **Ne işe yarar:** Ajanların kendi başlattığı yardımcı ajanları görmek.
- **Nerede:** **SUBAGENTLAR** sekmesi. Çalışanlar, ne yaptıkları ve konuşma kayıtları görünür.

### Süreçler
- **Ne işe yarar:** Ajanların başlattığı kabuk komutlarını, sunucuları ve açık portları görmek.
- **Nerede:** **SÜREÇLER** sekmesi. Takılan bir süreci buradan sonlandırabilirsin.

### Yedek ajanlar ve model seçimi

Her rolün (yönetici, yazılımcı, denetçi) bir **ana ajanı** ve sıralı en fazla **4 yedeği** olabilir; her halka bir araç
(Claude Code, Codex, opencode…), model, düşünme seviyesi ve yetki modudur. Ajan başlığındaki ada tıkla → **ajan ve
yedekleri** penceresi.

- **Geçici hata** (sağlayıcı aşırı yüklü, 5xx, bağlantı koptu): aynı ajan 30 sn, 2 dk, 5 dk arayla yeniden denenir.
  Başlıkta **deneme 1/3** görünür.
- **Denemeler biterse, limit dolarsa ya da giriş düşerse:** sıradaki yedeğe geçilir. Başlıkta **yedek 2/5** görünür.
  Yedeğe bir **devir notu** verilir: neden devraldığı, kendisinden son ne istendiği, açık görev, önceki ajanın son mesajı ve
  git'teki değişiklikler. Böylece işi baştan almaz.
- **Görev bitince** ana ajana dönülür (ana ajanın limiti hâlâ doluysa yedek devam eder).
- Yedek kalmadıysa eskisi gibi: limitte proje sıfırlanma saatine kadar duraklar; diğer hatalarda sohbete not düşülür.

**Model seç** düğmesi bir tablo açar: bağlam penceresi, akıl yürütme, 1M token başına liste fiyatı (models.dev), çıkış
tarihi, SelfDrive'ın o modelde son 7 günde gördüğü limit sayısı ve ödeme türü (**abonelik** ya da **API**). Sütun
başlığına tıklayınca sıralar; arama ve "yalnızca abonelik" süzgeci var. Aboneliklerin model başına limitleri
yayımlanmadığı için "Limit 7g" sütunu SelfDrive'ın kendi gözlemidir.

## Planlama ve pano

### Projelendirme
Sıfırdan başlayan bir projeyi koddan önce planlar. Ayrıntılar: [İlk proje](03-ilk-proje.md).

### WIP sınırı ve fazlar
- **WIP:** Yazılımcının aynı anda yapabileceği görev sayısı (varsayılan 1). Yönetici bir görevi bitirmeden yenisini
  gönderemez.
- **Fazlar:** Görev başlığındaki `P01`, `P02`… Pano üstündeki çizgide ilerleme görünür; bir faz bitince yönetici sana sorar.
- **Geri dönüş sayacı:** Doğrulamadan üç kez geri dönen görevin bölünmesi istenir.

### Bitti kontrolleri
- **Ne işe yarar:** Görev "bitti" dendiğinde SelfDrive'ın kendisinin çalıştırdığı komutlar (ör. `pnpm test`, `make ci`).
  Sonuçları doğrulamada kanıt olarak kullanılır.
- **Nerede:** Sağ çubukta **Doğrulama** panelinin üstü (denetçi açıkken görünür). Her satıra bir komut.

### Geçmiş ve rapor
- **GEÇMİŞ** sekmesi: seçtiğin zamandan beri her görev hareketi.
- **Rapor:** O aralığın tek sayfalık özeti. Her sabah otomatik de hazırlanır (Ayarlar → Sabah raporu).

### Kontrol noktaları
Biten her görevin git kaydı ve tek tıkla geri alma. Sağ çubukta, bekçinin üstündeki simge.

## Skill'ler

- **Ne işe yarar:** Ajanlara belirli işlerin nasıl yapılacağını öğreten talimat paketleri: test odaklı geliştirme, güvenlik
  incelemesi, eşzamanlılık, projelendirme…
- **Nerede:** Sağ çubukta **Skill'ler**. Proje başına açılıp kapatılır.
- **Kullanım kuralları:** Skill'e tıkla → **Kullanım kuralları**: hangi rol, ne zaman, zorunlu mu, öncelik. Zorunlu olanları
  ajan her uygun işte kullanmak ve raporunda belirtmek zorundadır.

### Yöneticinin skill seçmesi
1. Yönetici, projeyi planlarken ya da sen istediğinde, projeye uygun skill'leri gerekçeleriyle önerir.
2. Ekranda bir onay penceresi açılır: hangi skill, neden.
3. **Onayla** dersen açılır; ajanlar turlarını bitirince kullanmaya başlar. **Reddet** dersen yönetici aynı öneriyi
   tekrarlamaz.

İstersen yöneticiye doğrudan "bu projeye uygun skill'leri öner" diye yazabilirsin.

### Kendi skill'ini eklemek
Skill'ler panelinde **+**: GitHub bağlantısından, bilgisayarından (klasör ya da `SKILL.md`) ya da sıfırdan yazarak. Eklemeden
önce güvenlik taraması yapılır; lisans, betikler ve bağlantılar gösterilir.

## Belgeler

Ajanların okuması gereken belgeler (projelendirmenin yazdıkları dahil). Sağ çubukta **Belgeler**. Ayrıntılar:
[Skill'ler ve belgeler](08-skill-ve-belgeler.md).

## İzleme ve güvenlik ağı

| Özellik | Ne işe yarar | Nerede |
|---|---|---|
| Kullanım | Claude / Codex 5 saatlik ve haftalık kullanım, oturum bitişi | Sol panel |
| Sistem | CPU, bellek, disk, ajanların yükü, son 30 dakika | Sol panel |
| Bekçi | Takılan komut, bellek, limit, bekleyen karar | Sağ çubuğun en altı |
| Duraklat | Ajanları güvenli noktada durdur, sonra devam | Araç çubuğu |
| Güvenli yeniden başlatma | Güncelleme sonrası kaldığı yerden devam | Ayarlar → Sistem |
| Uyarılar | Ajan senden bir şey beklediğinde | Araç çubuğunda zil; tüm makineler için sol alttaki zil (Bana düşenler) |
| Bildirim ve efektler | Ekran parlaması, ses, masaüstü bildirimi | Ayarlar |

Sıradaki: [Makineler](11-makineler.md)
