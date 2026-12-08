import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareInnoVersion } from './prepare-inno-version.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const isDryRun = process.argv.includes('--dry-run');

function findIscc() {
  const candidates = [
    process.env.ISCC_PATH,
    process.env['ProgramFiles(x86)']
      ? join(process.env['ProgramFiles(x86)'], 'Inno Setup 6', 'ISCC.exe')
      : null,
    process.env.ProgramFiles
      ? join(process.env.ProgramFiles, 'Inno Setup 6', 'ISCC.exe')
      : null,
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'Programs', 'Inno Setup 6', 'ISCC.exe')
      : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    'Inno Setup 6 compiler (ISCC.exe) was not found. Install Inno Setup 6 or set ISCC_PATH.'
  );
}

const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
const appVersion = String(pkg.version || '0.2.3').trim();
const unpackedExe = join(rootDir, 'dist-electron', 'win-unpacked', 'TalkSync.exe');

if (!isDryRun && !existsSync(unpackedExe)) {
  throw new Error(
    `Missing unpacked Electron app: ${unpackedExe}. Run electron-builder --win dir first.`
  );
}

const isccPath = findIscc();
const issScript = join(rootDir, 'installer', 'talksync.iss');
const signWrapper = join(__dirname, 'prepare-inno-version.mjs');
const outputExeName = `TalkSync-Setup-v${appVersion}.exe`;
const outputPath = join(rootDir, 'dist-electron', outputExeName);
const hasThumbprint = Boolean(
  process.env.TALKSYNC_WIN_CERT_THUMBPRINT &&
    process.env.TALKSYNC_WIN_CERT_THUMBPRINT.trim()
);

const args = ['/Qp', `/DMyAppVersion=${appVersion}`];
if (hasThumbprint) {
  args.push('/DUseSignTool=1');
  args.push(`/Sevsign=$q${process.execPath}$q $q${signWrapper}$q $q${appVersion}$q $q${outputPath}$q $f`);
}
args.push(issScript);

if (isDryRun) {
  console.log(`[DRY-RUN] ISCC: ${isccPath}`);
  console.log(`[DRY-RUN] Version: ${appVersion}, Signed: ${hasThumbprint}`);
  console.log(`[DRY-RUN] Output: dist-electron/${outputExeName}`);
  console.log(`[DRY-RUN] Script: ${issScript}`);
  process.exit(0);
}

console.log(`Building ${outputExeName} (signed=${hasThumbprint})...`);
execFileSync(isccPath, args, {
  cwd: rootDir,
  stdio: 'inherit',
});
if (!hasThumbprint) {
  prepareInnoVersion(outputPath, appVersion);
}
