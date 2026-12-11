import { copyFileSync, mkdirSync } from 'node:fs';

const source = 'src-tauri/target/release/bundle/nsis/MeetingRoom_0.1.0_x64-setup.exe';
const destinationDirectory = '../frontend/dist/downloads';
mkdirSync(destinationDirectory, { recursive: true });
copyFileSync(source, `${destinationDirectory}/MeetingRoom-Windows.exe`);
console.log('Published frontend/dist/downloads/MeetingRoom-Windows.exe');
