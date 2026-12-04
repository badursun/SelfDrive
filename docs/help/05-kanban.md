# Kanban

![Kanban](img/kanban.png)

## Sütunlar

**Backlog** → **Yapılacak** → **Yapılıyor** → **İncelemede** → **Bitti**, ayrıca **Engelli**.

- Yazılımcının üzerinde çalıştığı görev **dolu sarı** görünür.
- Kartları sürükleyerek taşıyabilirsin. Yöneticiye otomatik not düşülür.
- Kartlardaki `0/2` işareti kabul kriterlerinin kaçının tamamlandığını, `↻2` ise görevin doğrulamadan kaç kez geri döndüğünü
  gösterir.

## Fazlar

Görev başlıkları faz ile başlar: `P01-T02 — …`. Panonun üstündeki çizgi fazları gösterir:

- Yeşil noktalar biten fazlar, mavi nokta şu anki faz, soluk olanlar sıradakiler.
- Noktanın çevresindeki halka o fazın ne kadarının bittiğini gösterir.
- Bir noktaya tıklayınca pano o faza süzülür.

Sağdaki ayarlar:

- **WIP**: yazılımcının aynı anda yapabileceği görev sayısı (varsayılan 1).
- **Faz geçişi**: bir faz bitince yönetici sana sorar (**bana sor**) ya da kendisi geçer (**otomatik**).

## Görev kartı

Karta tıklayınca açılır:

![Görev kartı](img/task-card.jpg)

- Solda açıklama ve yorumlar. **Düzenle** ile metni değiştirirsin.
- Sağda durum, öncelik, **İlerleme** (kabul kriterleri; tıklayarak işaretlenir), son doğrulama kararı ve görevin geçmişi.
- **Yazılımcıya gönder** görevi doğrudan yazılımcıya verir.

Kabul kriterleri açıklamadaki `- [ ] madde` satırlarıdır.

## Geçmiş

Alttaki **GEÇMİŞ** sekmesi, seçtiğin zamandan beri hangi görevin nereye gittiğini saat saat gösterir. **Rapor** düğmesi aynı
aralığın tek sayfalık özetini çıkarır. Bir süre uzak kalıp döndüğünde üstte "Sen yokken…" bandı çıkar.

Sıradaki: [Denetçi](06-denetci.md)
