import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

if (process.platform !== 'win32') {
  console.log('Skipping Windows native audio capture build on non-win32 platform.');
  process.exit(0);
}

const srcCpp = join(rootDir, 'tools', 'win-audio-capture', 'talksync-audio-capture.cpp');
const outDir = join(rootDir, 'electron-bin');
const outExe = join(outDir, 'talksync-audio-capture.exe');
const tmpObj = join(outDir, 'talksync-audio-capture.obj');

if (!existsSync(srcCpp)) {
  console.error('Missing C++ source:', srcCpp);
  process.exit(1);
}

const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const vswherePath = join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');

if (!existsSync(vswherePath)) {
  console.error('vswhere.exe not found at:', vswherePath);
  process.exit(1);
}

const vsInstallPath = execFileSync(
  vswherePath,
  [
    '-latest',
    '-products', '*',
    '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property', 'installationPath',
  ],
  { encoding: 'utf8' }
).trim();

if (!vsInstallPath) {
  console.error('Visual Studio C++ build tools not found.');
  process.exit(1);
}

const vsDevCmd = join(vsInstallPath, 'Common7', 'Tools', 'VsDevCmd.bat');
if (!existsSync(vsDevCmd)) {
  console.error('VsDevCmd.bat not found at:', vsDevCmd);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

const cmdLine = `"call "${vsDevCmd}" -no_logo -arch=x64 && cl.exe /nologo /O2 /GL /Gy /Gw /EHsc /std:c++17 /utf-8 /guard:cf /Fe:"${outExe}" /Fo:"${tmpObj}" "${srcCpp}" /link /LTCG /OPT:REF /OPT:ICF /DYNAMICBASE /HIGHENTROPYVA /NXCOMPAT /CETCOMPAT /NOCOFFGRPINFO /PDBALTPATH:%_PDB%"`;

try {
  execFileSync('cmd.exe', ['/d', '/s', '/c', cmdLine], {
    cwd: rootDir,
    stdio: 'inherit',
    windowsVerbatimArguments: true,
  });
} finally {
  for (const ext of ['.obj', '.pdb', '.iobj', '.ipdb', '.exp', '.lib']) {
    const junk = join(outDir, `talksync-audio-capture${ext}`);
    if (existsSync(junk)) {
      rmSync(junk, { force: true });
    }
  }
}

if (!existsSync(outExe)) {
  console.error('Build succeeded but executable missing:', outExe);
  process.exit(1);
}

console.log('Built native audio capture helper:', outExe);
