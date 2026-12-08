/**
 * Isolation hard-gate tests against the REAL production module.
 * Run: node src/lib/isolationHardGate.test.mjs
 *
 * Compiles isolationHardGate.ts + audioDeviceBinding.ts via tsc (no tsx dep),
 * then asserts evaluateIsolationHardGate / isolationGateDisabledReason.
 */

import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'isolation-gate-'));
let failed = 0;

function assert(name, cond) {
  if (!cond) {
    console.error('FAIL:', name);
    failed += 1;
  } else {
    console.log('PASS:', name);
  }
}

try {
  execFileSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      join(__dirname, 'isolationHardGate.ts'),
      join(__dirname, 'audioDeviceBinding.ts'),
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--lib',
      'es2020,dom',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' }
  );

  const gate = require(join(outDir, 'isolationHardGate.js'));
  const { evaluateIsolationHardGate, isolationGateDisabledReason } = gate;

  const talksyncOut = {
    deviceId: 'out-ts',
    kind: 'audiooutput',
    label: 'TalkSync Speaker (Rx)',
  };
  const talksyncIn = {
    deviceId: 'in-ts',
    kind: 'audioinput',
    label: 'TalkSync Microphone (Tx)',
  };
  const ear = {
    deviceId: 'ear-1',
    kind: 'audiooutput',
    label: 'Headphones (Realtek)',
  };
  const mic = {
    deviceId: 'mic-1',
    kind: 'audioinput',
    label: 'Microphone Array',
  };
  const vbOut = {
    deviceId: 'vb-out',
    kind: 'audiooutput',
    label: 'CABLE Input (VB-Audio Virtual Cable)',
  };
  const speaker = {
    deviceId: 'spk-1',
    kind: 'audiooutput',
    label: 'Speakers (Realtek)',
  };

  // A1 — happy path
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [mic, talksyncIn],
      outputs: [ear, talksyncOut],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: talksyncOut.deviceId,
      earphoneDeviceId: ear.deviceId,
    });
    assert('exact-talksync ready passes', r.ok === true);
    assert('happy path all checks green', r.checks.every((c) => c.pass));
  }

  // A2 — virtual earphone blocked
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [mic, talksyncIn],
      outputs: [talksyncOut, vbOut],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: talksyncOut.deviceId,
      earphoneDeviceId: vbOut.deviceId,
    });
    assert(
      'virtual earphone blocked',
      r.ok === false && r.blockers.some((b) => b.code === 'earphone_virtual')
    );
  }

  // A3 — default earphone blocked
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [mic, talksyncIn],
      outputs: [ear, talksyncOut],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: talksyncOut.deviceId,
      earphoneDeviceId: 'default',
    });
    assert(
      'default earphone blocked',
      r.ok === false && r.blockers.some((b) => b.code === 'earphone_unset')
    );
  }

  // A3b — Windows Chromium communications pseudo-device blocked as physical earphone
  {
    const commEarphone = {
      deviceId: 'communications',
      kind: 'audiooutput',
      label: 'Communications - Headphones (Realtek)',
    };
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [mic, talksyncIn],
      outputs: [ear, talksyncOut, commEarphone],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: talksyncOut.deviceId,
      earphoneDeviceId: commEarphone.deviceId,
    });
    assert(
      'communications pseudo-device blocked as physical earphone',
      r.ok === false && r.blockers.some((b) => b.code === 'earphone_virtual')
    );
  }

  // A4 — generic VB-Cable alone blocked
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'generic-fallback',
      inputs: [mic],
      outputs: [ear, vbOut],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: vbOut.deviceId,
      earphoneDeviceId: ear.deviceId,
    });
    assert(
      'generic VB-Cable alone blocked',
      r.ok === false && r.blockers.some((b) => b.code === 'pair_not_exact')
    );
  }

  // A5 — no-cable blocked
  {
    const r = evaluateIsolationHardGate({
      scanState: 'no-cable',
      bindingMode: 'missing',
      inputs: [mic],
      outputs: [ear],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: 'default',
      earphoneDeviceId: ear.deviceId,
    });
    assert(
      'no-cable blocked',
      r.ok === false && r.blockers.some((b) => b.code === 'missing_driver')
    );
    assert(
      'missing_driver checklist driver_pair is red',
      r.checks.find((c) => c.id === 'driver_pair')?.pass === false
    );
  }

  // A6 — enumeration race: empty device list still passes when exact-talksync ready
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [],
      outputs: [],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: talksyncOut.deviceId,
      earphoneDeviceId: ear.deviceId,
    });
    assert('ready race with empty device list passes', r.ok === true);
  }

  // B1 — stale earphone id when list is populated
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [mic, talksyncIn],
      outputs: [talksyncOut, speaker],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: talksyncOut.deviceId,
      earphoneDeviceId: 'ear-1',
    });
    assert(
      'stale earphone blocked',
      r.ok === false && r.blockers.some((b) => b.code === 'earphone_missing')
    );
  }

  // B2 — stale virtual Tx id when list is populated (AI leak risk)
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [mic, talksyncIn],
      outputs: [ear, speaker],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: 'out-ts',
      earphoneDeviceId: ear.deviceId,
    });
    assert(
      'stale virtual Tx blocked',
      r.ok === false && r.blockers.some((b) => b.code === 'virtual_tx_missing')
    );
  }

  // B3 — TalkSync pair exists but selected Tx is generic VB-Cable
  {
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: 'exact-talksync',
      inputs: [mic, talksyncIn],
      outputs: [ear, talksyncOut, vbOut],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: vbOut.deviceId,
      earphoneDeviceId: ear.deviceId,
    });
    assert(
      'generic Tx with system TalkSync pair blocked',
      r.ok === false &&
        r.blockers.some((b) => b.code === 'pair_not_exact') &&
        r.checks.find((c) => c.id === 'driver_pair')?.pass === false
    );
  }

  // v1.1 driver label ("TalkSync Voice Bridge (Tx Input)" + "TalkSync Virtual Microphone (Tx)")
  {
    const selectAutoAudioDevices = gate.selectAutoAudioDevices || require(join(outDir, 'audioDeviceBinding.js')).selectAutoAudioDevices;
    const bridgeOut = {
      deviceId: 'out-ts-bridge',
      kind: 'audiooutput',
      label: 'TalkSync Voice Bridge (Tx Input) (TalkSync Virtual Audio Cable)',
    };
    const micTx = {
      deviceId: 'in-ts-tx',
      kind: 'audioinput',
      label: 'TalkSync Virtual Microphone (Tx) (TalkSync Virtual Audio Cable)',
    };
    const sel = selectAutoAudioDevices([mic, micTx], [ear, bridgeOut]);
    const r = evaluateIsolationHardGate({
      scanState: 'ready',
      bindingMode: sel.mode,
      inputs: [mic, micTx],
      outputs: [ear, bridgeOut],
      micDeviceId: mic.deviceId,
      virtualMicDeviceId: sel.virtualOutput?.deviceId ?? 'default',
      earphoneDeviceId: ear.deviceId,
    });
    assert(
      'v1.1 TalkSync Voice Bridge label binds as exact-talksync and passes hard gate',
      sel.mode === 'exact-talksync' && sel.virtualOutput?.deviceId === bridgeOut.deviceId && r.ok === true
    );
  }

  // VB-Cable deterministic pair recognition + multi-cable channel pairing + physical speaker selection
  {
    const binding = require(join(outDir, 'audioDeviceBinding.js'));
    const selectAutoAudioDevices = binding.selectAutoAudioDevices;
    const selectPreferredPhysicalDevice = binding.selectPreferredPhysicalDevice;

    const vbIn = {
      deviceId: 'vb-in-mic',
      kind: 'audioinput',
      label: 'CABLE Output (VB-Audio Virtual Cable)',
    };
    const vbSel = selectAutoAudioDevices([mic, vbIn], [ear, vbOut]);
    assert(
      'VB-Cable Input/Output pair binds as verified-vbcable with zero warnings',
      vbSel.mode === 'verified-vbcable' &&
        vbSel.virtualOutput?.deviceId === vbOut.deviceId &&
        vbSel.virtualInput?.deviceId === vbIn.deviceId &&
        vbSel.warnings.length === 0
    );

    const vbAOut = {
      deviceId: 'vb-a-out',
      kind: 'audiooutput',
      label: 'CABLE-A Input (VB-Audio Virtual Cable A)',
    };
    const vbBOut = {
      deviceId: 'vb-b-out',
      kind: 'audiooutput',
      label: 'CABLE-B Input (VB-Audio Virtual Cable B)',
    };
    const vbBIn = {
      deviceId: 'vb-b-in',
      kind: 'audioinput',
      label: 'CABLE-B Output (VB-Audio Virtual Cable B)',
    };
    const vbChanSel = selectAutoAudioDevices([mic, vbBIn], [ear, vbAOut, vbBOut]);
    assert(
      'Multi-cable VB-Audio pairs matching channel tags (CABLE-B <-> CABLE-B)',
      vbChanSel.mode === 'verified-vbcable' &&
        vbChanSel.virtualOutput?.deviceId === vbBOut.deviceId &&
        vbChanSel.virtualInput?.deviceId === vbBIn.deviceId
    );

    const findVirtualInput = binding.findMeetingPresetVirtualInput;
    const browserAliases = [
      { ...vbBOut, deviceId: 'default' },
      { ...vbBIn, deviceId: 'communications' },
    ];
    const devices = [ear, talksyncOut, talksyncIn, vbAOut, vbBOut, vbBIn, vbIn, ...browserAliases];
    assert(
      'meeting presets resolve the selected TalkSync and VB-Cable pairs',
      findVirtualInput(talksyncOut, devices, talksyncIn.label) === talksyncIn &&
        findVirtualInput(vbBOut, devices, vbBIn.label.toLowerCase()) === vbBIn &&
        findVirtualInput(vbBOut, devices) === vbBIn
    );
    assert(
      'meeting presets reject physical, default alias and stale output selections',
      !findVirtualInput(ear, devices) &&
        !findVirtualInput(browserAliases[0], devices) &&
        !findVirtualInput({ ...vbBOut, deviceId: 'missing' }, devices)
    );
    assert(
      'meeting presets reject unpaired tags, alias-only inputs and duplicate real input names',
      !findVirtualInput(vbAOut, devices) &&
        !findVirtualInput(vbBOut, [vbBOut, browserAliases[1]]) &&
        !findVirtualInput(vbBOut, [...devices, { ...vbBIn, deviceId: 'duplicate' }])
    );
    assert(
      'meeting presets reject a native fallback to a different virtual mic',
      !findVirtualInput(vbBOut, devices, vbIn.label) &&
        !findVirtualInput(vbBOut, devices, talksyncIn.label) &&
        !findVirtualInput(vbBOut, devices, '')
    );

    const hdmiOut = {
      deviceId: 'hdmi-1',
      kind: 'audiooutput',
      label: 'LG ULTRAGEAR (NVIDIA High Definition Audio)',
      groupId: 'grp-hdmi',
    };
    const realtekOut = {
      deviceId: 'realtek-1',
      kind: 'audiooutput',
      label: 'Speakers (Realtek(R) Audio)',
      groupId: 'grp-realtek',
    };
    const defaultAlias = {
      deviceId: 'default',
      kind: 'audiooutput',
      label: '기본값 - Speakers (Realtek(R) Audio)',
      groupId: 'grp-realtek',
    };
    const pickedByGroup = selectPreferredPhysicalDevice([defaultAlias, hdmiOut, realtekOut, vbOut], 'audiooutput');
    assert(
      'selectPreferredPhysicalDevice matches default groupId over first HDMI output',
      pickedByGroup?.deviceId === realtekOut.deviceId
    );

    const pickedByOsName = selectPreferredPhysicalDevice(
      [hdmiOut, realtekOut, vbOut],
      'audiooutput',
      'Speakers (Realtek(R) Audio)'
    );
    assert(
      'selectPreferredPhysicalDevice matches OS FriendlyName over first HDMI output',
      pickedByOsName?.deviceId === realtekOut.deviceId
    );

    const pickedNonDisplayFallback = selectPreferredPhysicalDevice([hdmiOut, realtekOut, vbOut], 'audiooutput');
    assert(
      'selectPreferredPhysicalDevice skips NVIDIA monitor audio when no default alias is available',
      pickedNonDisplayFallback?.deviceId === realtekOut.deviceId
    );

    const vb16chOut = {
      deviceId: 'vb-16ch-out',
      kind: 'audiooutput',
      label: 'CABLE In 16ch (VB-Audio Virtual Cable)',
    };
    const vbPref2ch = selectAutoAudioDevices([mic, vbIn], [ear, vb16chOut, vbOut]);
    assert(
      'selectAutoAudioDevices prefers standard 2ch CABLE Input over CABLE In 16ch when both exist',
      vbPref2ch.mode === 'verified-vbcable' &&
        vbPref2ch.virtualOutput?.deviceId === vbOut.deviceId &&
        vbPref2ch.virtualInput?.deviceId === vbIn.deviceId
    );
    const vbFallback16ch = selectAutoAudioDevices([mic, vbIn], [ear, vb16chOut]);
    assert(
      'selectAutoAudioDevices supports CABLE In 16ch as verified-vbcable fallback when 2ch CABLE Input is absent',
      vbFallback16ch.mode === 'verified-vbcable' &&
        vbFallback16ch.virtualOutput?.deviceId === vb16chOut.deviceId &&
        vbFallback16ch.virtualInput?.deviceId === vbIn.deviceId
    );

    assert(
      'mapVirtualOutputToMeetingMicLabel maps VB-Cable, CABLE-A, CABLE In 16ch, and TalkSync outputs cleanly',
      binding.mapVirtualOutputToMeetingMicLabel('TalkSync Voice Bridge (Tx Input)') === 'TalkSync Virtual Microphone (Tx)' &&
        binding.mapVirtualOutputToMeetingMicLabel('CABLE-A Input (VB-Audio Virtual Cable A)') === 'CABLE-A Output (VB-Audio Virtual Cable A)' &&
        binding.mapVirtualOutputToMeetingMicLabel('CABLE In 16ch (VB-Audio Virtual Cable)') === 'CABLE Output (VB-Audio Virtual Cable)'
    );

    assert(
      'isDeviceMatchingDefaultAlias returns true for matching physical default and false when default is virtual',
      binding.isDeviceMatchingDefaultAlias(realtekOut, defaultAlias) === true &&
        binding.isDeviceMatchingDefaultAlias(hdmiOut, defaultAlias) === false &&
        binding.isDeviceMatchingDefaultAlias(realtekOut, {
          deviceId: 'default',
          kind: 'audiooutput',
          label: '기본값 - CABLE Input (VB-Audio Virtual Cable)',
          groupId: 'grp-vb',
        }) === false
    );
  }

  // disabled reason helper
  {
    const r = evaluateIsolationHardGate({
      scanState: 'scanning',
      bindingMode: 'missing',
      inputs: [],
      outputs: [],
      micDeviceId: 'default',
      virtualMicDeviceId: 'default',
      earphoneDeviceId: 'default',
    });
    const reason = isolationGateDisabledReason(r);
    assert('disabled reason non-empty when blocked', reason.length > 0);
  }

  if (failed > 0) {
    console.error(`\n${failed} test(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('\nAll isolation hard-gate tests passed (real module)');
  }
} catch (err) {
  console.error('TEST HARNESS ERROR:', err instanceof Error ? err.message : err);
  if (err?.stdout) console.error(String(err.stdout));
  if (err?.stderr) console.error(String(err.stderr));
  process.exitCode = 1;
} finally {
  if (existsSync(outDir)) {
    try {
      rmSync(outDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
