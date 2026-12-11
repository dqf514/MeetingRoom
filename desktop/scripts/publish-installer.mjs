import { copyFileSync, mkdirSync } from 'node:fs';

const source = 'src-tauri/target/release/bundle/nsis/MeetingRoom_0.1.0_x64-setup.exe';
const destinationDirectory = '../frontend/dist/downloads';
const releaseDirectory = 'release';
mkdirSync(destinationDirectory, { recursive: true });
mkdirSync(releaseDirectory, { recursive: true });
copyFileSync(source, `${destinationDirectory}/MeetingRoom-Windows.exe`);
copyFileSync(source, `${releaseDirectory}/MeetingRoom-Windows.exe`);
console.log('Published frontend/dist/downloads/MeetingRoom-Windows.exe');
console.log('Updated desktop/release/MeetingRoom-Windows.exe');
