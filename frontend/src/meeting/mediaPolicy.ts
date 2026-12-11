import { VideoPreset, type AudioCaptureOptions, type RoomConnectOptions, type RoomOptions } from 'livekit-client';

export const ENHANCED_NOISE_KEY = 'meeting_enhanced_noise';

export function getMediaAccessIssue(): string {
  if (!window.isSecureContext || !navigator.mediaDevices) {
    const port = window.location.port ? `:${window.location.port}` : '';
    return `当前地址不允许使用麦克风、摄像头或共享屏幕。若在服务器本机操作，请改用 http://127.0.0.1${port}；其他设备请通过 HTTPS 访问。`;
  }
  if (typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    return '当前浏览器不支持会议媒体功能，请使用最新版 Edge、Chrome 或 Safari。';
  }
  return '';
}

export const MEETING_ROOM_OPTIONS: RoomOptions = {
  adaptiveStream: true,
  dynacast: true,
  disconnectOnPageLeave: true,
  stopLocalTrackOnUnpublish: true,
  singlePeerConnection: true,
  audioCaptureDefaults: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
    sampleRate: 48000,
    sampleSize: 16,
  },
  videoCaptureDefaults: {
    resolution: { width: 1280, height: 720, frameRate: 24 },
  },
  publishDefaults: {
    audioPreset: { maxBitrate: 32000, priority: 'high' },
    dtx: true,
    red: true,
    forceStereo: false,
    videoCodec: 'vp8',
    simulcast: true,
    videoEncoding: { maxBitrate: 1_100_000, maxFramerate: 24, priority: 'medium' },
    videoSimulcastLayers: [
      new VideoPreset(320, 180, 120_000, 15, 'low'),
      new VideoPreset(640, 360, 400_000, 20, 'low'),
    ],
    screenShareEncoding: { maxBitrate: 2_000_000, maxFramerate: 15, priority: 'medium' },
  },
};

export const MEETING_CONNECT_OPTIONS: RoomConnectOptions = {
  subscriberAllowPause: true,
  peerConnectionTimeout: 15000,
  websocketTimeout: 15000,
};

export function getMeetingAudioCaptureOptions(): AudioCaptureOptions {
  return {
    ...MEETING_ROOM_OPTIONS.audioCaptureDefaults,
    noiseSuppression: { ideal: true },
    voiceIsolation: { ideal: window.localStorage.getItem(ENHANCED_NOISE_KEY) === 'true' },
  };
}

export const SCREEN_SHARE_CAPTURE_OPTIONS = {
  audio: true,
  video: { displaySurface: 'window' as const },
  selfBrowserSurface: 'exclude' as const,
};

export const SCREEN_SHARE_PUBLISH_OPTIONS = {
  audioPreset: { maxBitrate: 48000, priority: 'high' as const },
  dtx: false,
  red: true,
  degradationPreference: 'maintain-resolution' as const,
};
