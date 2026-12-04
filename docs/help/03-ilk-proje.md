# İlk proje: projelendirme sihirbazı

## 1. Projeyi ekle

Sol üstte **PROJELER** başlığındaki **+** düğmesine bas.

![Yeni proje](img/new-project.png)

- **Klasör**: projenin duracağı yer. Pencerenin üstündeki gezgin ekrandaki makinenin klasörlerini gösterir ve o makinenin
  **proje klasörü**nden başlar (`~/Developer/projects` varsa o, yoksa `~/selfdrive-projects`).
  - Yol çubuğundaki her parça tıklanır; **Proje klasörü** / **Ev** oraya döner; **süz** kutusu listeyi daraltır; göz
    simgesi gizli dosyaları açar; **Yeni klasör** bulunduğun yerde klasör oluşturup seçer.
  - Klasörler önce, dosyalar soluk renkte (boyut ve tarihle) listelenir. Git depoları kırmızı klasörle, teknoloji
    (Node, Go, Python…) ve zaten SelfDrive projesi olanlar etiketle görünür.
  - Tıklamak seçer, çift tık ya da Enter içine girer, Backspace üst klasöre çıkar, ok tuşları gezer.
  - Sağdaki önizleme seçili klasörü anlatır: içindekiler, git dalı, CLAUDE.md / AGENTS.md, README'nin başı.
  - **Klasör** alanına bir yol yazıp Enter'a basarsan gezgin oraya gider. Hiç klasör seçmeyip yalnızca **Ad** yazarsan
    proje, proje klasöründe kendi alt klasörüyle oluşturulur.
- **Projelendirme sihirbazıyla başla**: sıfırdan başlıyorsan açık bırak.

## 2. Ne yapacaksın?

Sihirbaz dört adımdır. İlkinde projeyi anlatırsın: ne yapacağını, kimin kullanacağını, olmazsa olmaz özellikleri ve
kısıtları. Klasörde zaten kod varsa son kutuyu işaretle; yönetici önce onu okur.

![Sihirbaz: ne yapacaksın](img/plan-brief.jpg)

## 3. Teknoloji

- **Yapay zekâ önersin**: yönetici 2-3 seçenek hazırlar; her birinin bileşenleri, artıları, eksileri ve neden uygun olduğu
  görünür. Birini seç.
- **Kendim belirleyeceğim**: kullanmak istediğin teknolojileri yaz.

![Sihirbaz: teknoloji](img/plan-stacks.jpg)

**Planlamayı başlat** dediğinde yönetici çalışmaya başlar. Pencereyi kapatabilirsin; planlama arka planda sürer, hazır olunca
pencere yeniden açılır.

## 4. Planlama: yönetici projeyi nasıl organize eder

Yönetici, SelfDrive ile gelen **project-planning** skill'inin adımlarını izler:

1. **Anlar:** Özeti ve seçilen teknolojiyi okur; klasörde kod varsa önce onu inceler. Kapsam içini ve dışını, kullanıcıları
   ve "bitti"nin ne demek olduğunu netleştirir.
2. **Belgeleri yazar** (`docs/agents/` altında, Belgeler panelinde görünür):
   - **brief**: problem, kullanıcılar, kapsam, başarı ölçütleri (zorunlu)
   - **architecture**: teknoloji ve nedeni, bileşenler, veri modeli, çalıştırma ve kurulum
   - **decisions**: alınan kararlar, alternatifleri ve gerekçesi
   - **conventions**: klasör yapısı, kod kuralları, test stratejisi, her görevin "bitti" tanımı (zorunlu)
3. **Fazlara böler:** `P01` her zaman temeldir (proje iskeleti, kontroller, uçtan uca çalışan en basit yol). Sonraki her faz
   kullanıcının görebileceği bir dilim teslim eder.
4. **Görevleri yazar:** `P02-T03 — Giriş formunu ekle` gibi; her görevde bağlam, yapılacaklar, bağımlılıklar ve `- [ ]`
   kabul kriterleri bulunur. `P01` görevleri **Yapılacak**'a, diğerleri **Backlog**'a girer.
5. **Tutarlılık kontrolü yapar:** Her özellik bir görevle karşılanıyor mu, bağımlılıklar geriye mi bakıyor, her görevin
   kontrol edilebilir kriteri var mı, belgeler ve görevler aynı şeyi mi söylüyor, testler planlanmış mı.
6. **Sana sunar.** Bu sürede yazılımcıya iş verilmez ve kod yazılmaz.

## 5. İnceleme

![Sihirbaz: inceleme](img/plan-review.jpg)

- **Özet**, **fazlar**, **tutarlılık kontrolü** ve **belgeler** görünür. Belge adına tıklayınca içeriği açılır.
- Beğenmediğin bir şey varsa **Değişiklik iste** kutusuna yaz. Yönetici belgeleri ve görevleri günceller, planı yeniden sunar.
- Hazır olduğunda **Kabul et ve başlat**. Yönetici ilk görevi yazılımcıya verir ve iş başlar.

Planlama sırasında yönetici bir skill önerebilir; onay penceresi çıkar:

![Skill önerisi](img/skill-approval.jpg)

Sihirbazı sonradan açmak için araç çubuğundaki **değnek simgesini** (Projelendir) kullan.

Sıradaki: [Ekran düzeni](04-ekran.md)
