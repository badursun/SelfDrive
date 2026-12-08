# SelfDrive — çalışma notları

Genel bakış ve kullanım: `README.md`. Burada yalnızca kodda kolay görülmeyenler var.

- Çalıştırma: `pnpm dev` (daemon 1881 + Vite 5317). Test için ayrı veri/port: `SELFDRIVE_HOME=<dir> SELFDRIVE_PORT=4399`;
  Vite'ı da aynı `SELFDRIVE_PORT` ile başlat (proxy hedefi buradan okunur).
- Kontrol: `pnpm typecheck`, `pnpm build`.
- node-pty'nin `spawn-helper`'ı pnpm build script'leri engellediğinde exec bitini kaybeder → `scripts/fix-pty.mjs` (postinstall).
- Codex app-server protokol tipleri: `codex app-server generate-ts --out <dir>`; alan adlarını tahmin etme, oradan bak.
- Claude yetki modları CLI sürümüyle değişir: `claude --help | grep -A3 permission-mode` (2.1.335: manual, acceptEdits, auto, dontAsk, plan, bypassPermissions).
- Claude `--resume` transcript dosyası yoksa ajanı hemen kapatır; `claudeSessionArgs` bunu kontrol eder.
- Alt ajan ortamından üst ajan oturum işaretleri silinir (`server/env.ts`); yoksa Claude "child session" olur ve transcript kaydetmez.
- Uyandırma mantığının tamamı `server/orchestrator.ts`; yeni CLI = `server/adapters/registry.ts` ya da `~/.selfdrive/adapters.json`.
- Hook `additionalContext` ile verilen metni Claude "güvenilmez araç çıktısı" sayıp yok sayıyor (denendi). Ajanlar arası mesaj
  her zaman kullanıcı turu olarak teslim edilir; hook'lar sadece olay toplar.
- `PermissionRequest` hook'u TUI'de de headless'ta da çalışır; boş `{}` dönerse TUI kendi sorusunu gösterir.
- Claude `Stop` hook'u arka plan subagent'ı sürerken de gelir (`background_tasks` dolu); tur bitmiş sayılmamalı.
- Claude subagent transcript'i: `~/.claude/projects/<slug>/<session>/subagents/agent-<id>.jsonl`.
- Terminal diyalogları `@xterm/headless` ekran modelinden okunur (`server/agents/pty.ts` DIALOGS).
- UI: `react-resizable-panels` v4 — `Group/Panel/Separator`; sayı = px, string = yüzde.
- Yıkıcı komut koruması (`server/guard.ts`): Claude'da `PreToolUse` hook'u (bypass modda da çalışır), Codex'te kendi
  `PreToolUse` hook'u (`-c hooks.PreToolUse=…`). Codex hook'u yalnızca güvenilirse çalıştırır: `server/codexGuard.ts`
  `hooks/list`'ten özeti alıp `~/.codex/config.toml` `hooks.state` altına tek kayıt yazar. `-c` ile verilen
  `hooks.state` yok sayılır; `--dangerously-bypass-hook-trust` repo hook'larını da açtığı için kullanılmaz.
  Hook komutu sabit (URL ortam değişkeninden), yoksa özet her açılışta değişir.
