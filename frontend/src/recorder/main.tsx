/**
 * Egress custom template.
 * Egress opens this page in headless Chrome with `?url=&token=&layout=` and waits for the
 * console lines START_RECORDING / END_RECORDING.
 */
import EgressHelperImport from '@livekit/egress-sdk';
import {
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';

type VideoEntry = {
  sid: string;
  source: Track.Source;
  participant: RemoteParticipant;
  video: HTMLVideoElement;
  tile: HTMLDivElement;
};

type Helper = {
  getLiveKitURL: () => string;
  getAccessToken: () => string;
  getLayout: () => string;
  setRoom: (room: Room) => void;
  startRecording: () => void;
  endRecording: () => void;
  onLayoutChanged: (cb: (layout: string) => void) => void;
};

const helper = ((
  typeof (EgressHelperImport as Partial<Helper>)?.getLiveKitURL === 'function'
    ? EgressHelperImport
    : (EgressHelperImport as { default?: Helper }).default
) ?? {}) as Helper;

/* ------------------------------------------------------------------- params */

const wsUrl = helper.getLiveKitURL();
const token = helper.getAccessToken();
let layoutName = (helper.getLayout() || 'grid').toLowerCase();
let lightTheme = layoutName.endsWith('-light');
let baseLayout = lightTheme ? layoutName.slice(0, -'-light'.length) : layoutName;

/* --------------------------------------------------------------------- dom */

const style = document.createElement('style');
style.textContent = `
  html, body, #recorder-root { margin:0; padding:0; width:100%; height:100%; overflow:hidden; }
  #recorder-root { background:var(--root-bg); }
  .stage { display:flex; gap:8px; width:100%; height:100%; padding:8px; box-sizing:border-box; }
  .stage[data-mode="grid"] { display:grid; grid-auto-rows:1fr; }
  .main { flex:1 1 auto; min-width:0; min-height:0; display:flex; }
  .side { flex:0 0 22%; min-width:0; display:flex; flex-direction:column; gap:8px; overflow:hidden; }
  .tile { position:relative; flex:1 1 0; min-width:0; min-height:0; overflow:hidden;
          background:var(--tile-bg); border-radius:6px; }
  .tile video { width:100%; height:100%; object-fit:contain; background:#000; display:block; }
  .tile .name { position:absolute; left:8px; bottom:8px; padding:2px 8px; border-radius:4px;
                font:12px/1.4 "Segoe UI","Microsoft YaHei",sans-serif; color:#fff;
                background:rgba(0,0,0,.6); max-width:80%; overflow:hidden;
                text-overflow:ellipsis; white-space:nowrap; }
  .empty { display:flex; align-items:center; justify-content:center; width:100%; height:100%;
           font:16px/1.4 "Segoe UI","Microsoft YaHei",sans-serif; color:#6b7686; }
`;
document.head.appendChild(style);

const root = document.getElementById('recorder-root') as HTMLDivElement;
const stage = document.createElement('div');
stage.className = 'stage';
const gridEl = document.createElement('div');
gridEl.style.cssText = 'display:contents';
const mainEl = document.createElement('div');
mainEl.className = 'main';
const sideEl = document.createElement('div');
sideEl.className = 'side';
const audioBox = document.createElement('div');
audioBox.style.display = 'none';
stage.append(mainEl, sideEl);
root.append(stage, audioBox);

const emptyHint = document.createElement('div');
emptyHint.className = 'empty';
emptyHint.textContent = '等待参会者入会…';

/* -------------------------------------------------------------------- state */

const room = new Room({ adaptiveStream: false, dynacast: false });
const videos = new Map<string, VideoEntry>();
let activeSpeaker: string | null = null;
let started = false;

function applyTheme(): void {
  root.style.setProperty('--root-bg', lightTheme ? '#f5f6f8' : '#0b0e13');
  root.style.setProperty('--tile-bg', lightTheme ? '#ffffff' : '#12161d');
}

applyTheme();

function makeTile(entry: { video: HTMLVideoElement; participant: RemoteParticipant }): HTMLDivElement {
  const tile = document.createElement('div');
  tile.className = 'tile';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = entry.participant.name || entry.participant.identity;
  tile.append(entry.video, name);
  return tile;
}

function render(): void {
  const self = room.localParticipant?.identity;
  const entries = [...videos.values()].filter((e) => e.participant.identity !== self);
  const screens = entries.filter((e) => e.source === Track.Source.ScreenShare);
  const cameras = entries.filter((e) => e.source === Track.Source.Camera);

  let mainEntry: VideoEntry | null = screens[0] ?? null;
  let sideEntries: VideoEntry[] = [];
  let gridEntries: VideoEntry[] = [];

  if (mainEntry) {
    sideEntries = baseLayout === 'single-speaker' ? [] : cameras;
  } else if (baseLayout === 'grid') {
    gridEntries = cameras;
  } else {
    mainEntry = cameras.find((c) => c.participant.identity === activeSpeaker) ?? cameras[0] ?? null;
    sideEntries = baseLayout === 'single-speaker' ? [] : cameras.filter((c) => c !== mainEntry);
  }

  stage.dataset.mode = gridEntries.length > 0 ? 'grid' : 'focus';
  stage.style.gridTemplateColumns =
    gridEntries.length > 0 ? `repeat(${Math.ceil(Math.sqrt(gridEntries.length))}, minmax(0, 1fr))` : '';

  mainEl.replaceChildren();
  sideEl.replaceChildren();
  gridEl.replaceChildren();

  if (gridEntries.length > 0) {
    mainEl.style.display = 'none';
    sideEl.style.display = 'none';
    if (!gridEl.isConnected) stage.append(gridEl);
    for (const entry of gridEntries) gridEl.append(entry.tile);
    return;
  }

  gridEl.remove();
  mainEl.style.display = 'flex';
  sideEl.style.display = sideEntries.length > 0 ? 'flex' : 'none';
  mainEl.replaceChildren(mainEntry ? mainEntry.tile : emptyHint);
  for (const entry of sideEntries) sideEl.append(entry.tile);
}

function addVideo(track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant): void {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  track.attach(video);
  void video.play().catch(() => undefined);
  const entry: VideoEntry = { sid: publication.trackSid, source: publication.source, participant, video, tile: document.createElement('div') };
  entry.tile = makeTile(entry);
  videos.set(publication.trackSid, entry);
  render();
}

function removeVideo(publication: RemoteTrackPublication): void {
  const entry = videos.get(publication.trackSid);
  if (!entry) return;
  entry.video.srcObject = null;
  entry.video.remove();
  entry.tile.remove();
  videos.delete(publication.trackSid);
  render();
}

function addAudio(track: RemoteTrack, participant: RemoteParticipant): void {
  const el = document.createElement('audio');
  el.autoplay = true;
  el.dataset.identity = participant.identity;
  track.attach(el);
  audioBox.append(el);
  void el.play().catch(() => undefined);
}

function removeAudio(track: RemoteTrack): void {
  track.detach().forEach((el) => el.remove());
}

/* ------------------------------------------------------------------- events */

room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
  if (track.kind === Track.Kind.Video) addVideo(track, publication, participant);
  else addAudio(track, participant);
});

room.on(RoomEvent.TrackUnsubscribed, (track, publication) => {
  if (track.kind === Track.Kind.Video) removeVideo(publication);
  else removeAudio(track);
});

room.on(RoomEvent.ParticipantConnected, () => render());
room.on(RoomEvent.ParticipantDisconnected, () => render());
room.on(RoomEvent.TrackMuted, () => render());
room.on(RoomEvent.TrackUnmuted, () => render());
room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
  activeSpeaker = speakers[0]?.identity ?? null;
  render();
});

room.on(RoomEvent.Disconnected, () => {
  started = false;
});

helper.onLayoutChanged((next: string) => {
  layoutName = (next || 'grid').toLowerCase();
  lightTheme = layoutName.endsWith('-light');
  baseLayout = lightTheme ? layoutName.slice(0, -'-light'.length) : layoutName;
  applyTheme();
  render();
});

/* --------------------------------------------------------------------- boot */

async function main(): Promise<void> {
  await room.connect(wsUrl, token, { autoSubscribe: true });
  helper.setRoom(room);
  render();

  /* give the first video frames a moment before signalling readiness */
  window.setTimeout(() => {
    if (started) return;
    started = true;
    helper.startRecording();
  }, 800);
}

void main().catch((err) => {
  console.error('recorder: failed to start', err);
});
