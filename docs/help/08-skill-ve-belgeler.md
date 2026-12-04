# Skill'ler ve proje belgeleri

## Skill'ler

Skill, ajana belirli bir işin nasıl yapılacağını anlatan talimat paketidir (test odaklı geliştirme, güvenlik incelemesi,
projelendirme…). Sağ çubuktaki **Skill'ler** paneli:

- SelfDrive ile gelen, kaynağı ve lisansı doğrulanmış skill'leri listeler. Proje başına açıp kapatırsın.
- Skill'e tıklayınca içeriğini okur, düzenler ve **kullanım kurallarını** (hangi rol ne zaman, zorunlu mu) belirlersin.
- **+** ile kendi skill'ini eklersin: GitHub bağlantısından, bilgisayarından ya da sıfırdan yazarak. Eklemeden önce güvenlik
  taraması yapılır ve sen seçmeden hiçbir şey eklenmez.

Eklediğin skill'ler projede değil `~/.selfdrive/skills/` altında durur.

Yönetici projeye uygun skill'leri gerekçeleriyle önerebilir; ekranda bir onay penceresi açılır ve sen onaylarsan açılır.
Ayrıntılar: [Özellik rehberi → Yöneticinin skill seçmesi](10-ozellik-rehberi.md).

## Proje belgeleri

Sağ çubuktaki **Belgeler** paneli, ajanların okuması gereken belgeleri (skill matrisi, API sözleşmesi, ek kurallar…)
yönetir:

- Belgeler projede `docs/agents/` altında durur.
- `CLAUDE.md` / `AGENTS.md` içine işaretli bir bölüm eklenir; böylece Claude, Codex ve opencode bunları SelfDrive dışında da
  görür. Senin yazdığın kısma dokunulmaz.
- Her belge için "ne zaman okunsun" ve **zorunlu** seçeneği vardır.

Projelendirme sihirbazının yazdığı belgeler de bu paneldedir.

Sıradaki: [Ayarlar ve menü çubuğu](09-ayarlar.md)
