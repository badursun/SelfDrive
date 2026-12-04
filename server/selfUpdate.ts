import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, statSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DATA_DIR, ROOT } from './config.ts';
import { t } from './i18n.ts';

/**
 * An installed SelfDrive (scripts/install.sh) updating itself from a paired machine's release:
 * download the bundle the manifest names for this platform, check its sha256, unpack it next to the current one,
 * switch app/current, and exit — the service manager (systemd / launchd) starts the new version. The previous
 * version stays for `selfdrive rollback`. A different Node version needs the installer (it brings the runtime).
 */
const run = promisify(execFile);

/** "0.1.0 03abebb3af" of the running code: the release marker of a bundle, else the git HEAD of a checkout. */
export function build(): { version: string; commit: string | null; installed: boolean } {
  const marker = join(ROOT, 'RELEASE');
  // a file, not the release/ folder of a checkout (macOS file names ignore case)
  if (existsSync(marker) && statSync(marker).isFile()) {
    const [version, commit] = readFileSync(marker, 'utf8').trim().split(/\s+/);
    return { version, commit: commit ?? null, installed: ROOT.startsWith(join(DATA_DIR, 'app')) || isInstalled() };
  }
  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {}
  return { version: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version, commit, installed: false };
}
const isInstalled = () => existsSync(join(DATA_DIR, 'install.env')) && existsSync(join(DATA_DIR, 'app', 'current'));

const target = () =>
  process.platform === 'darwin' ? 'darwin' : process.platform === 'linux' && process.arch === 'x64' ? 'linux_x64' : process.platform === 'linux' && process.arch === 'arm64' ? 'linux_arm64' : null;

export interface UpdateJob {
  state: 'running' | 'restarting' | 'error' | 'done';
  step: string;
  from: string | null;
  to: string | null;
  error?: string;
  at: number;
}
let job: UpdateJob | null = null;
export const updateJob = () => job;

const sha256 = (f: string) =>
  new Promise<string>((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(f)
      .on('data', (d) => h.update(d))
      .on('end', () => ok(h.digest('hex')))
      .on('error', fail);
  });

/** `from` = a release base URL (e.g. a paired machine's invite: http://100.x:1881/mesh/release/<token>). */
export async function selfUpdate(from: string, busy: () => string[], restart: () => void) {
  if (job?.state === 'running' || job?.state === 'restarting') throw new Error(t('Güncelleme zaten sürüyor'));
  const b = build();
  if (!isInstalled()) throw new Error(t('Bu makine kurulumla değil kaynak koddan çalışıyor; orada git pull ile güncellenir'));
  const work = busy();
  if (work.length) throw new Error(t('Çalışan ajanlar var ({list}); önce projeleri duraklat', { list: work.join(', ') }));
  const plat = target();
  if (!plat) throw new Error(t('desteklenmeyen platform {platform}', { platform: `${process.platform}/${process.arch}` }));
  job = { state: 'running', step: t('sürüm bilgisi'), from: `${b.version} ${b.commit ?? ''}`.trim(), to: null, at: Date.now() };
  void (async () => {
    const tmp = join(tmpdir(), `selfdrive-update-${Date.now()}`);
    try {
      const env = await (await fetch(`${from}/manifest.env`, { signal: AbortSignal.timeout(30_000) })).text();
      const get = (k: string) => env.split('\n').find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1) ?? '';
      const version = get('VERSION'),
        commit = get('COMMIT'),
        nodeV = get('NODE_VERSION');
      const file = get(`BUNDLE_${plat}_FILE`),
        sum = get(`BUNDLE_${plat}_SHA`);
      if (!version || !file || !sum) throw new Error(t('bu sürümde {platform} paketi yok', { platform: plat }));
      // these become file and folder names here: plain names only, nothing like ../
      const safe = (v: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(v) && !v.includes('..');
      if (![version, file].every(safe) || (commit && !safe(commit)) || !/^[a-f0-9]{64}$/.test(sum)) throw new Error(t('sürüm bilgisi geçersiz'));
      job!.to = `${version} ${commit}`;
      if (commit && commit === b.commit) {
        job = { ...job!, state: 'done', step: t('zaten güncel') };
        return;
      }
      if (nodeV && `v${nodeV}` !== process.version) throw new Error(t('yeni sürüm Node {wanted} istiyor (bu makinede {current}); kurulum komutunu yeniden çalıştır', { wanted: nodeV, current: process.version }));
      mkdirSync(tmp, { recursive: true });
      job!.step = t('paket indiriliyor');
      const res = await fetch(`${from}/${file}`, { signal: AbortSignal.timeout(10 * 60_000) });
      if (!res.ok) throw new Error(t('paket alınamadı (HTTP {status})', { status: res.status }));
      writeFileSync(join(tmp, file), Buffer.from(await res.arrayBuffer()));
      job!.step = t('özet doğrulanıyor');
      const got = await sha256(join(tmp, file));
      if (got !== sum) throw new Error(t('özet tutmuyor (beklenen {expected}…, gelen {got}…)', { expected: sum.slice(0, 12), got: got.slice(0, 12) }));
      job!.step = t('açılıyor');
      await run('tar', ['-xzf', join(tmp, file), '-C', tmp]);
      const apps = join(DATA_DIR, 'app');
      const dest = join(apps, `${version}-${commit}`);
      rmSync(dest, { recursive: true, force: true });
      renameSync(join(tmp, 'selfdrive'), dest);
      const cur = join(apps, 'current');
      const prev = existsSync(cur) ? readlinkSync(cur) : null;
      rmSync(cur, { force: true });
      symlinkSync(dest, cur);
      // keep the new and the previous one (for rollback)
      for (const d of readdirSync(apps)) {
        const p = join(apps, d);
        if (d !== 'current' && p !== dest && p !== prev) rmSync(p, { recursive: true, force: true });
      }
      // the `selfdrive` command may have changed too
      const cli = join(dest, 'scripts', 'selfdrive-cli.sh');
      if (existsSync(cli)) writeFileSync(join(DATA_DIR, 'bin', 'selfdrive'), readFileSync(cli, 'utf8').replace(/__SD_HOME__/g, DATA_DIR).replace(/__SD_ENV__/g, join(DATA_DIR, 'install.env')), { mode: 0o755 });
      job = { ...job!, state: 'restarting', step: t('yeniden başlatılıyor') };
      setTimeout(restart, 800);
    } catch (e: any) {
      job = { ...job!, state: 'error', step: t('olmadı'), error: e.message };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  })();
  return job;
}
