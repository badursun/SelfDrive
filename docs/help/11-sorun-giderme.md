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
