import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const binary = process.argv[2];
if (!binary) throw new Error('Usage: node scripts/sign-windows.mjs <binary>');

const certificateBase64 = process.env.WINDOWS_CODESIGN_PFX_BASE64;
const required = process.env.WINDOWS_CODESIGN_REQUIRED === 'true';
if (!certificateBase64) {
  if (required) throw new Error('WINDOWS_CODESIGN_PFX_BASE64 is required for release builds');
  console.log(`Windows code signing skipped for ${binary}`);
  process.exit(0);
}

function signtoolPath() {
  if (process.env.SIGNTOOL_PATH) return process.env.SIGNTOOL_PATH;
  const located = spawnSync('where.exe', ['signtool.exe'], { encoding: 'utf8' });
  if (located.status !== 0 || !located.stdout.trim()) throw new Error('signtool.exe was not found. Install the Windows SDK or set SIGNTOOL_PATH.');
  return located.stdout.trim().split(/\r?\n/)[0];
}

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'meetingroom-codesign-'));
try {
  const certificatePath = join(temporaryDirectory, 'codesign.pfx');
  writeFileSync(certificatePath, Buffer.from(certificateBase64, 'base64'), { mode: 0o600 });
  const sign = spawnSync(signtoolPath(), [
    'sign', '/fd', 'SHA256',
    '/f', certificatePath,
    '/p', process.env.WINDOWS_CODESIGN_PASSWORD || '',
    '/tr', 'http://timestamp.digicert.com',
    '/td', 'SHA256',
    binary,
  ], { stdio: 'inherit' });
  if (sign.error || sign.status !== 0) throw sign.error || new Error(`Windows code signing failed for ${binary}`);
  const verify = spawnSync(signtoolPath(), ['verify', '/pa', binary], { stdio: 'inherit' });
  if (verify.error || verify.status !== 0) throw verify.error || new Error(`Windows signature verification failed for ${binary}`);
  console.log(`Windows Authenticode signature verified for ${binary}`);
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
