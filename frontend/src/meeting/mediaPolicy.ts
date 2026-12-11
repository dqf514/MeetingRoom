import { useEffect, useState } from 'react';
import { VideoPreset, type AudioCaptureOptions, type RoomConnectOptions, type RoomOptions } from 'livekit-client';
import { getMediaPolicy } from '../api/endpoints';
import type { MediaPolicy } from '../api/types';

export const ENHANCED_NOISE_KEY = 'meeting_enhanced_noise';

export const DEFAULT_MEDIA_POLICY: MediaPolicy = {
  camera_width: 1280,
  camera_height: 720,
  camera_framerate: 24,
  camera_bitrate: 1_100_000,
  screen_width: 1920,
  screen_height: 1080,
  screen_framerate: 30,
  screen_bitrate: 4_000_000,
};

export function useMeetingMediaPolicy(): MediaPolicy {
  const [policy, setPolicy] = useState(DEFAULT_MEDIA_POLICY);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const next = await getMediaPolicy();
        if (active) setPolicy((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
      } catch {
        // Keep the last valid policy during transient network errors.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  return policy;
}

export function getMediaAccessIssue(): string {
  if (!window.isSecureContext || !navigator.mediaDevices) {
    const port = window.location.port ? `:${window.location.port}` : '';
    return `当前地址不允许使用麦克风、摄像头或共享屏幕。若在服务器本机操作，请改用 http://127.0.0.1${port}；其他设备请通过 HTTPS 访问。`;
  }
  if (typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    return '当前浏览器不支持会议媒体功能，请使用最新版 Edge、Chrome、Safari 或 MeetingRoom 桌面客户端。';
  }
  return '';
}

export function getMeetingRoomOptions(policy: MediaPolicy): RoomOptions {
  return {
    adaptiveStream: true,
    dynacast: true,
    disconnectOnPageLeave: true,
    stopLocalTrackOnUnpublish: true,
    singlePeerConnection: false,
    audioCaptureDefaults: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      sampleRate: 48000,
      sampleSize: 16,
    },
    videoCaptureDefaults: {
      resolution: { width: policy.camera_width, height: policy.camera_height, frameRate: policy.camera_framerate },
    },
    publishDefaults: {
      audioPreset: { maxBitrate: 32000, priority: 'high' },
      dtx: true,
      red: true,
      forceStereo: false,
      videoCodec: 'vp8',
      simulcast: true,
      videoEncoding: { maxBitrate: policy.camera_bitrate, maxFramerate: policy.camera_framerate, priority: 'medium' },
      videoSimulcastLayers: [
        new VideoPreset(320, 180, 120_000, 15, 'low'),
        new VideoPreset(640, 360, 400_000, 20, 'low'),
      ],
      screenShareEncoding: { maxBitrate: policy.screen_bitrate, maxFramerate: policy.screen_framerate, priority: 'medium' },
    },
  };
}

export const MEETING_CONNECT_OPTIONS: RoomConnectOptions = {
  subscriberAllowPause: true,
  peerConnectionTimeout: 15000,
  websocketTimeout: 15000,
};

export function getMeetingAudioCaptureOptions(): AudioCaptureOptions {
  return {
    echoCancellation: true,
    autoGainControl: true,
    channelCount: 1,
    sampleRate: 48000,
    sampleSize: 16,
    noiseSuppression: { ideal: true },
    voiceIsolation: { ideal: window.localStorage.getItem(ENHANCED_NOISE_KEY) === 'true' },
  };
}

export function getScreenShareCaptureOptions(policy: MediaPolicy) {
  return {
    audio: true,
    video: {
      displaySurface: 'window' as const,
      width: { ideal: policy.screen_width },
      height: { ideal: policy.screen_height },
      frameRate: { ideal: policy.screen_framerate, max: policy.screen_framerate },
    },
    selfBrowserSurface: 'exclude' as const,
  };
}

export function getScreenSharePublishOptions(policy: MediaPolicy) {
  return {
    audioPreset: { maxBitrate: 48000, priority: 'high' as const },
    dtx: false,
    red: true,
    degradationPreference: 'maintain-resolution' as const,
    videoEncoding: { maxBitrate: policy.screen_bitrate, maxFramerate: policy.screen_framerate, priority: 'medium' as const },
  };
}
