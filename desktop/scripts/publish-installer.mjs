import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const version = config.version;
const installerName = `MeetingRoom_${version}_x64-setup.exe`;
const source = `src-tauri/target/release/bundle/nsis/${installerName}`;
const signaturePath = `${source}.sig`;
const downloadBaseUrl = (process.env.DESKTOP_DOWNLOAD_BASE_URL || 'https://github.com/dqf514/MeetingRoom/releases/latest/download').replace(/\/+$/, '');
if (!existsSync(source)) throw new Error(`Installer not found: ${source}`);
if (!existsSync(signaturePath)) throw new Error(`Updater signature not found: ${signaturePath}. Set TAURI_SIGNING_PRIVATE_KEY before packaging.`);

const destinationDirectory = '../frontend/dist/downloads';
const releaseDirectory = 'release';
mkdirSync(destinationDirectory, { recursive: true });
mkdirSync(releaseDirectory, { recursive: true });
copyFileSync(source, `${destinationDirectory}/MeetingRoom-Windows.exe`);
copyFileSync(source, `${releaseDirectory}/${installerName}`);
copyFileSync(source, `${releaseDirectory}/MeetingRoom-Windows.exe`);

const manifest = {
  version,
  notes: process.env.RELEASE_NOTES || `MeetingRoom ${version}`,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature: readFileSync(signaturePath, 'utf8').trim(),
      url: `${downloadBaseUrl}/MeetingRoom-Windows.exe`,
    },
  },
};
const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
writeFileSync(`${releaseDirectory}/latest.json`, serialized);
writeFileSync(`${destinationDirectory}/latest.json`, serialized);
console.log(`Published MeetingRoom ${version} installer and signed update manifest`);
