# Ekran düzeni

![Ana ekran](img/main.jpg)

| Bölge | Ne var |
|---|---|
| Sol | Projeler, kullanım (Claude / Codex), sistem (CPU, bellek, disk). Başlıklara tıklayınca katlanır. |
| Üst çubuk | Başlat/kapat, duraklat, proje yolu, projelendirme, otopilot, tam otomatik, heartbeat, uyarılar |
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

Sıradaki: [Kanban](05-kanban.md)
