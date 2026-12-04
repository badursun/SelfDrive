# Ekran düzeni

![Ana ekran](img/main.jpg)

| Bölge | Ne var |
|---|---|
| Sol | Projeler, kullanım (Claude / Codex), sistem (CPU, bellek, disk). Başlıklara tıklayınca katlanır. |
| Üst çubuk | Başlat/kapat, duraklat, proje yolu, projelendirme, üç hap (**Sürüş**, **Ritim**, **Koruma**), uyarılar |
| Orta | Solda **Yönetici** (sohbet), sağda **Yazılımcı** (terminal). Renkler: yönetici mor, yazılımcı turuncu, denetçi camgöbeği. |
| Alt | Kanban, geçmiş, iletişim, alt ajanlar, süreçler, akış, tetikleyiciler |
| Sağ çubuk | Denetçi, doğrulama, skill'ler, belgeler, kontrol noktaları; en altta Bekçi |

## Ajan başlığı

Rol etiketine tıklayarak aracı (Claude Code, Codex…), modeli ve **yetki** seviyesini seçersin. Yetki seçenekleri aracın
kendi seçenekleridir:

| Araç | Seçenekler (çok sorandan hiç sormayana) |
|---|---|
| Claude Code | Ask every time · Accept edits · Plan only · Auto (classifier) · Bypass permissions |
| Codex | Read only (ask) · Workspace write, ask when needed · Workspace write, never ask · Bypass approvals and sandbox |

**Bypass** seçenekleri hiçbir şey sormaz; yalnızca güvendiğin kodda kullan. Seçiliyken ajan başlığı kırmızı çerçeveyle
uyarır. Denetçi için salt okunur bir seçenek yeterlidir.

Başlıktaki diğer düğmeler: turu durdur, context'i sıkıştır, yeniden başlat, kapat, oturumlar, yeni oturum.

## Yazma kutusu

- **Enter** gönderir, **Shift+Enter** yeni satır.
- Kutu boşken **↑** son gönderdiğin mesajları getirir.
- Ajan meşgulse mesajın sıraya alınır ve turu bitince iletilir.

## Onaylar

Bir ajan izin istediğinde ya da senden karar beklediğinde ekranın kenarı parlar, bir uyarı penceresi açılır ve (izin
verdiysen) masaüstü bildirimi gelir. Uyarıyı "Sonra" ile ertelersen araç çubuğundaki zil ile geri açarsın.

## Üst çubuktaki haplar

Birbiriyle ilgili ayarlar tek bir hapta durur. Simgeler ayarın durumunu renkle söyler (açıksa renkli, kapalıysa soluk);
üstüne gelince (telefonda dokununca) her ayarın adı, kısa açıklaması ve anahtarı açılır.

| Hap | İçindekiler |
|---|---|
| **Sürüş** | Otopilot (pusula), Tam otomatik (şimşek) |
| **Ritim** | Heartbeat (kalp; köşedeki sayı dakika), Tetikleyiciler (takvim; köşedeki sayı adet), "Şimdi uyandır" |
| **Koruma** | Sigorta (kalkan; dolmaya yaklaşınca sarıya döner), Bekçi (göz; rengi Bekçi'nin durumu) |

## Bana düşenler

Sol çubuğun altındaki **zil**, tüm makinelerde seni bekleyenlerin toplamını gösterir. Tıklayınca açılan pencere makine
makine ayrılır: ajanların soruları (seçenekliyse doğrudan yanıtlanır), limit ya da bellek yüzünden duraklayan projeler
(**Devam et**), engelli görevler ve giriş yapılmamış ajan araçları (**Giriş yap**). **Aç** o projeyi ekrana getirir;
başka bir makinedeyse ekran o makineye geçer.

Sıradaki: [Kanban](05-kanban.md)

## Telefonda ve dar ekranda

Ekran 860 pikselden darsa düzen değişir:

- **Ortada sekmeler:** Yönetici · Yazılımcı · Denetçi (açıksa) · Kanban. Her sekmedeki nokta o ajanın durumunu gösterir.
- **Ajan başlığı:** Araç adı (kırmızı nokta = onay istemeden çalışır), context doluluğu ve tek bir ana düğme (çalışıyorsa **Durdur**, kapalıysa **Başlat**). Diğer işlemler (sıkıştır, yeniden başlat, kapat, oturumlar, model ve yetki) **⋯** menüsünde. Altındaki satır ajanın ne yaptığını söyler; dokununca tamamı açılır.
- **Kanban:** Sütunlar tek tek gösterilir; üstteki çiplerden sütun seçilir. İlk açılışta işi olan ilk sütun gelir.
- **Sol çubuk:** Klasör simgesi Projeler · Kullanım · Sistem çekmecesini açar; proje seçince kapanır.
- **Sağ çubuk:** Simgelerin altında kısa adları yazar. Paneller içeriğin üstüne açılır; **‹ Geri** ile kapanır.
- **Araç çubuğu:** İki satırdır; düğmelerin altında ne işe yaradıkları yazar. Seyrek kullanılanlar **Diğer** menüsündedir.
