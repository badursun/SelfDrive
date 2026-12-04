# Sorun giderme

**Ajan başlamıyor, "not installed" diyor.** Aracın kurulu ve `PATH` içinde olduğundan emin ol (`claude --version`,
`codex --version`). Menü çubuğundan başlatıyorsan SelfDrive'ı bir kez terminalden `pnpm start` ile aç.

**Yönetici duruyor, ilerlemiyor.** Araç çubuğundaki zilde bir uyarı var mı bak. Sigorta atmış olabilir; uyarıdan "Devam et"i
seç ya da sigorta sınırını yükselt. Otopilotun açık olduğundan emin ol.

**"Klasöre güvenilsin mi?" sorusu.** Claude bir klasörde ilk kez açılırken sorar. Ajanın başlığında çıkan karttan
**Evet**'i seç.

**Limit doldu.** Proje kendiliğinden duraklar ve sıfırlanma saatinde devam eder. Adres çubuğunda ne zaman devam edeceği
yazar.

**Parolayı unuttum.** Bu bilgisayarda `node scripts/reset-password.mjs` çalıştır, sonra `127.0.0.1` üzerinden yenisini belirle.

**Veriler nerede?** `~/.selfdrive/`: veritabanı, eklediğin skill'ler, günlük (`daemon.log`). Başka bir yer için
`SELFDRIVE_HOME`, başka bir port için `SELFDRIVE_PORT` kullan.

**Ağdaki SelfDrive'lar listesinde makine çıkmıyor.** O makinede SelfDrive açık mı, **Makineler arası bağlantı** açık mı,
Tailscale iki makinede de aynı hesapla açık mı bak. Yine çıkmazsa **Listede yoksa adresi elle gir**'e o makinenin
Tailscale adresini (`100.x.y.z` ya da `makine.tailnet.ts.net`) yaz.

**"Bağlantı reddedildi" / "ulaşılamıyor".** Karşı makinede SelfDrive kapalı, makineler arası bağlantısı kapalı ya da
Tailscale bağlı değil. Linux sunucularda güvenlik duvarının `tailscale0` arayüzünden gelen trafiğe izin verdiğinden emin ol.

**"Bu makineyle eşleşme artık geçerli değil".** Karşı makinede eşleşme kaldırılmış. Makineler penceresinden yeniden eşle.

**Eşlemeler ve makine kimliği nerede?** `~/.selfdrive/node.json` (bu makine) ve `~/.selfdrive/peers.json` (eşli makineler,
yalnızca senin okuyabileceğin izinle). `peers.json` silinirse tüm eşleşmeler gider.
