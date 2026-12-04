# Denetçi

Denetçi, yazılımcının "bitti" dediği işi **bağımsız olarak** kontrol eden üçüncü ajandır. Raporu olduğu gibi kabul etmez:
değişen kodu okur, testleri kendisi çalıştırır ve her kabul kriterini tek tek işaretler. O onaylamadan görev kapanmaz.

## Açmak

1. Sağ çubuktaki **Denetçi** simgesine tıkla.
2. **Denetçiyi ekle**.
3. Başlığından aracını ve modelini seç. Yazılımcıdan farklı bir model seçmek kör noktaları azaltır.

![Denetçi](img/auditor.png)

Denetçi kod değiştirmez; yalnızca okur ve kontrol eder.

## Nasıl çalışır

1. Yazılımcı görevi bitirip rapor verir. Görev **İncelemede** sütununa geçer.
2. SelfDrive görev boyunca ne değiştiğini kaydetmiştir: commit'ler, dosyalar, çalıştırılan komutlar. Varsa projenin "bitti"
   kontrollerini de çalıştırır.
3. Denetçi bunları ve kodu inceler, kararını verir:
   - **Kabul**: görev **Bitti**'ye geçer.
   - **Düzeltme gerekli** ya da **Kanıt eksik**: görev geri döner, bulgular yöneticiye gider ve yönetici görevi yeniden verir.
4. Üç kez geri dönen görevin bölünmesi istenir.

Kararlar ve kanıtlar sağ çubuktaki **Doğrulama** panelinde görev görev görünür. Görev kartının sağında da son karar ve madde
madde sonuçlar yer alır.

Denetçi kapalıysa doğrulamayı yönetici yapar.

Sıradaki: [Gece çalışması](07-gece-calismasi.md)
