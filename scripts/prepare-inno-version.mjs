import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, toNamespacedPath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Format, NtExecutable, NtExecutableResource, Resource } from 'resedit';
import signer from './electron-builder-sign-win.cjs';

// IMAGE_RESOURCE_DIRECTORY entries contain a numeric ID and a resource-relative
// child offset. Bit 31 distinguishes a subdirectory from a data descriptor.
function findResourceChild(section, directory, id, isDirectory) {
  const count = section.readUInt16LE(directory + 12) + section.readUInt16LE(directory + 14);
  for (let i = 0; i < count; i++) {
    const entry = directory + 16 + 8 * i;
    if (section.readUInt32LE(entry) !== id) continue;
    const child = section.readUInt32LE(entry + 4);
    assert.equal(Boolean(child >>> 31), isDirectory, 'Unexpected PE resource tree');
    return child & 0x7fffffff;
  }
  throw new Error('Missing PE version resource directory entry');
}

function checkWindowsVersion(file, version) {
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$v = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:TALKSYNC_VERSION_FILE)',
    'if ($v.FileVersion -cne $env:TALKSYNC_FILE_VERSION) { exit 1 }',
    "if ((@($v.FileMajorPart,$v.FileMinorPart,$v.FileBuildPart,$v.FilePrivatePart) -join '.') -cne $env:TALKSYNC_FILE_VERSION) { exit 1 }",
  ].join('\n');
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, TALKSYNC_VERSION_FILE: file, TALKSYNC_FILE_VERSION: version },
    windowsHide: true,
  });
}

export function prepareInnoVersion(file, appVersion) {
  assert.match(appVersion, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const expected = appVersion + '.0';
  const image = readFileSync(file);
  const exe = NtExecutable.from(image); // Rejects executables with Authenticode certificates.
  const { Resource: resourceType, Certificate } = Format.ImageDirectoryEntry;
  const directories = exe.newHeader.optionalHeaderDataDirectory;
  assert.deepEqual(directories.get(Certificate), { virtualAddress: 0, size: 0 });
  const section = exe.getSectionByEntry(resourceType);
  assert.equal(section?.info.name, '.rsrc');
  assert.equal(directories.get(resourceType).virtualAddress, section.info.virtualAddress);
  const entries = NtExecutableResource.from(exe).entries.filter(entry => entry.type === 16);
  assert.equal(entries.length, 1, 'Expected a single Inno RT_VERSION resource');
  const [entry] = entries;
  const [info] = Resource.VersionInfo.fromEntries(entries);
  const languages = info.getAllLanguagesForStringValues();
  assert.equal(languages.length, 1);
  const [language] = languages;
  const current = info.getStringValues(language).FileVersion;
  assert.equal(current.replace(/ +$/, ''), expected, 'Unexpected Inno file version');
  if (current === expected) {
    checkWindowsVersion(file, expected);
    return;
  }

  // Reserialize VERSIONINFO into its existing slot. Rebuilding the whole PE
  // can move Inno's appended setup data, whose offsets must stay unchanged.
  info.setStringValue(language, 'FileVersion', expected, false);
  const encoded = Buffer.from(info.generateResource().bin);
  const resource = image.subarray(section.info.pointerToRawData,
    section.info.pointerToRawData + section.info.sizeOfRawData);
  const type = findResourceChild(resource, 0, entry.type, true);
  const name = findResourceChild(resource, type, entry.id, true);
  const descriptor = findResourceChild(resource, name, entry.lang, false);
  const offset = resource.readUInt32LE(descriptor) - section.info.virtualAddress;
  const size = resource.readUInt32LE(descriptor + 4);
  assert.ok(offset >= 0 && offset + size <= resource.length && encoded.length <= size);
  assert.ok(resource.subarray(offset, offset + size).equals(Buffer.from(entry.bin)));
  encoded.copy(resource, offset);
  resource.fill(0, offset + encoded.length, offset + size);
  resource.writeUInt32LE(encoded.length, descriptor + 4);

  const candidate = file + '.' + randomUUID() + '.exe';
  try {
    writeFileSync(candidate, image, { flag: 'wx' });
    checkWindowsVersion(candidate, expected);
    renameSync(candidate, file);
  } finally {
    rmSync(candidate, { force: true });
  }
}

function sameWindowsPath(a, b) {
  return toNamespacedPath(a).toLowerCase() === toNamespacedPath(b).toLowerCase();
}

// ISCC also invokes the same sign tool for its temporary uninstaller.
if (process.argv[1] && sameWindowsPath(process.argv[1], fileURLToPath(import.meta.url))) {
  const [version, outputPath, target] = process.argv.slice(2);
  if (sameWindowsPath(target, outputPath)) {
    prepareInnoVersion(target, version);
  } else {
    assert.match(basename(target), /^uninst\.e(?:32|64)\.tmp$/i, 'Unexpected Inno signing target');
  }
  await signer.sign({ path: target });
}
