# Sen yokken: tam otomatik, duraklatma, Bekçi

## Tam otomatik

Araç çubuğundaki **şimşek simgesi**. Açıkken:

- İzin istekleri otomatik onaylanır.
- Ajanlar boşta kalırsa ve panoda iş varsa yönetici dürtülür.
- Bir faz bitince ayara göre sana sorulur ya da sıradaki faza geçilir.

Bu ayarlar üst çubuktaki **Sürüş**, **Ritim** ve **Koruma** haplarındadır; üstüne gelince açılır.
**Otopilot** (pusula simgesi) ajanların birbirini kendiliğinden uyandırmasıdır; kapalıyken yalnızca sen yönetirsin.
**Heartbeat** yöneticiyi belirli aralıklarla uyandırır. **Sigorta**, sen bir şey yazmadan yapılabilecek otomatik uyandırma
sayısını sınırlar; dolunca otopilot kapanır ve sana sorulur. Gece çalışması için sınırı yükselt ya da 0 (sınırsız) yap.

## Duraklat

Araç çubuğundaki **duraklat** düğmesi:

- Çalışan ajanlar elindeki adımı güvenli bir noktaya getirip durur. Kapanmazlar.
- Duraklatılmışken ajanlar arası mesajlar, uyandırmalar ve heartbeat bekletilir. Senin yazdıkların yine iletilir.
- **Devam et** ile kaldıkları yerden sürerler.

Proje adresi çubuğu duraklatılmışken ikiye bölünür ve sağ tarafta durum ile **Devam et** düğmesi görünür.

## Bekçi

Sağ çubuğun en altındaki karakter. 20 saniyede bir şunlara bakar:

- **Uzun süren komutlar**: 20 dakikada ajana takılıp takılmadığını sorar, 45 dakikada sana sorar, tam otomatikte 90 dakikada
  turu keser.
- **Bellek**: baskı kritikse projeleri duraklatır, normale dönünce devam ettirir.
- **Kullanım limitleri** ve **seni bekleyen kararlar**.

![Bekçi](img/bekci.png)

## Sabah raporu

Her gün belirlediğin saatte (varsayılan 08:00) o gün hareket olan projeler için tek sayfalık rapor hazırlanır: bitenler,
geri dönenler, engelliler, senden beklenen kararlar, olaylar, commit'ler ve faz ilerlemesi.

## Güvenli yeniden başlatma

**Ayarlar → Sistem → Güvenli yeniden başlat** (ya da menü çubuğu uygulaması): projeler duraklatılır, SelfDrive yeniden başlar,
ajanlar aynı oturumlarıyla açılıp kaldıkları yerden devam eder.

## Kontrol noktaları

Sağ çubuktaki **kontrol noktaları** paneli biten her görevin git kaydını tutar: commit'ler, değişen satırlar, commit
edilmemiş değişiklik uyarısı. **Geri al** görevin commit'lerini `git revert` ile geri alır; geçmiş silinmez.

Sıradaki: [Skill'ler ve belgeler](08-skill-ve-belgeler.md)
