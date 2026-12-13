import { Camera, CameraOff, Mic, Speaker, Video, VideoOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocalParticipant, usePreviewTracks, useRoomContext } from '@livekit/components-react';
import { LocalVideoTrack, Track } from 'livekit-client';
import { Button, ErrorText, Field, Modal, inputClass } from '../components/ui';
import { patchMeeting } from '../api/endpoints';
import type { Meeting } from '../api/types';
import { useAuth } from '../components/AuthProvider';
import { describeError } from '../lib/errors';
import { ENHANCED_NOISE_KEY, getMediaAccessIssue, useMeetingMediaPolicy } from './mediaPolicy';

function useDeviceList(kind: MediaDeviceKind, open: boolean, onError: (error: Error) => void) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const refresh = useCallback(async () => {
    try {
      const items = await navigator.mediaDevices.enumerateDevices();
      setDevices(items.filter((item) => item.kind === kind));
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  }, [kind, onError]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh);
  }, [open, refresh]);

  return { devices, refresh };
}

function deviceOptions(devices: MediaDeviceInfo[], fallback: string) {
  return devices.map((device, index) => (
    <option key={device.deviceId} value={device.deviceId}>{device.label || `${fallback} ${index + 1}`}</option>
  ));
}

export function MediaSettingsDialog({ open, onClose, code, meeting, hostToken, isHost, onMeetingChange }: { open: boolean; onClose: () => void; code: string; meeting: Meeting; hostToken: string; isHost: boolean; onMeetingChange: (meeting: Meeting) => void }) {
  const room = useRoomContext();
  const { token: accessCode } = useAuth();
  const mediaPolicy = useMeetingMediaPolicy();
  const { localParticipant, isCameraEnabled } = useLocalParticipant();
  const mediaAccessIssue = getMediaAccessIssue();
  const [cameraId, setCameraId] = useState(() => room.getActiveDevice('videoinput') ?? 'default');
  const [microphoneId, setMicrophoneId] = useState(() => room.getActiveDevice('audioinput') ?? 'default');
  const [outputId, setOutputId] = useState(() => room.getActiveDevice('audiooutput') ?? 'default');
  const [previewEnabled, setPreviewEnabled] = useState(true);
  const [enhancedNoise, setEnhancedNoise] = useState(() => window.localStorage.getItem(ENHANCED_NOISE_KEY) === 'true');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDeviceError = useCallback((deviceError: Error) => setError(describeError(deviceError)), []);
  const cameras = useDeviceList('videoinput', open, onDeviceError);
  const microphones = useDeviceList('audioinput', open, onDeviceError);
  const outputs = useDeviceList('audiooutput', open, onDeviceError);
  const outputSupported = 'setSinkId' in HTMLMediaElement.prototype;
  const cameraAllowed = meeting.camera_enabled;
  const previewTracks = usePreviewTracks({
    audio: false,
    video: open && cameraAllowed && previewEnabled && !isCameraEnabled && !mediaAccessIssue ? {
      deviceId: cameraId ? { ideal: cameraId } : undefined,
      resolution: { width: mediaPolicy.camera_width, height: mediaPolicy.camera_height, frameRate: mediaPolicy.camera_framerate },
    } : false,
  }, onDeviceError);
  const publishedCamera = localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack;
  const previewTrack = previewEnabled ? publishedCamera ?? previewTracks?.find((track): track is LocalVideoTrack => track instanceof LocalVideoTrack) : undefined;

  useEffect(() => {
    const element = videoRef.current;
    if (!element || !previewTrack) return;
    previewTrack.attach(element);
    return () => { previewTrack.detach(element); };
  }, [previewTrack]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setCameraId(room.getActiveDevice('videoinput') ?? cameras.devices[0]?.deviceId ?? 'default');
    setMicrophoneId(room.getActiveDevice('audioinput') ?? microphones.devices[0]?.deviceId ?? 'default');
    setOutputId(room.getActiveDevice('audiooutput') ?? 'default');
  }, [open]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function toggleCamera() {
    await run(async () => {
      await localParticipant.setCameraEnabled(!isCameraEnabled, {
        deviceId: cameraId ? { ideal: cameraId } : undefined,
        resolution: { width: mediaPolicy.camera_width, height: mediaPolicy.camera_height, frameRate: mediaPolicy.camera_framerate },
      });
      await Promise.all([cameras.refresh(), microphones.refresh(), outputs.refresh()]);
    });
  }

  async function changeCameraPermission(enabled: boolean) {
    await run(async () => {
      const updated = await patchMeeting(code, hostToken, { camera_enabled: enabled }, accessCode);
      onMeetingChange(updated);
    });
  }

  async function toggleEnhancedNoise(enabled: boolean) {
    setEnhancedNoise(enabled);
    window.localStorage.setItem(ENHANCED_NOISE_KEY, String(enabled));
    const audioTrack = localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
    if (!audioTrack) return;
    await run(() => audioTrack.applyConstraints({
      echoCancellation: { ideal: true },
      autoGainControl: { ideal: true },
      noiseSuppression: { ideal: true },
      voiceIsolation: { ideal: enabled },
    }));
  }

  return (
    <Modal open={open} title="媒体设备" onClose={onClose} width="max-w-4xl" bodyClassName="p-5 sm:p-6" footer={<Button variant="confirm" onClick={onClose}>完成</Button>}>
      {isHost ? <section className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-line bg-panel-2/35 px-4 py-3"><div><h3 className="text-sm font-semibold text-ink">允许开启摄像头</h3><p className="mt-1 text-xs leading-5 text-ink-dim">关闭后立即停止所有参会者的摄像头发布，新会议默认禁止</p></div><button type="button" role="switch" aria-label="允许开启摄像头" aria-checked={cameraAllowed} disabled={busy} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${cameraAllowed ? 'bg-confirm' : 'bg-line'}`} onClick={() => void changeCameraPermission(!cameraAllowed)}><span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${cameraAllowed ? 'translate-x-6' : 'translate-x-1'}`} /></button></section> : null}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(300px,.8fr)]">
        <section aria-labelledby="camera-settings">
          <div className="flex items-center justify-between gap-3">
            <h3 id="camera-settings" className="flex items-center gap-2 text-base font-semibold text-ink"><Video aria-hidden="true" className="h-5 w-5 text-link" />摄像头</h3>
            <Button size="xs" variant="ghost" disabled={isCameraEnabled} onClick={() => setPreviewEnabled((current) => !current)}>{previewEnabled ? '关闭预览' : '开启预览'}</Button>
          </div>
          <div className="relative mt-3 flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-line bg-slate-950 text-white">
            {previewTrack ? <video ref={videoRef} autoPlay muted playsInline className="h-full w-full object-cover" /> : <div className="flex flex-col items-center gap-2 text-sm text-slate-300"><VideoOff aria-hidden="true" className="h-8 w-8" /><span>{isCameraEnabled ? '预览已关闭' : '摄像头未开启'}</span></div>}
            <span className="absolute bottom-3 left-3 rounded-lg bg-black/65 px-2.5 py-1 text-xs text-white">{isCameraEnabled ? '正在向参会者展示' : '仅本地预览'}</span>
          </div>
          <div className="mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Field label="摄像头设备"><select className={inputClass} value={cameraId} disabled={busy || Boolean(mediaAccessIssue)} onChange={(event) => {
              const deviceId = event.target.value;
              setCameraId(deviceId);
              if (isCameraEnabled) void run(async () => { await room.switchActiveDevice('videoinput', deviceId, true); });
            }}>{cameras.devices.length ? deviceOptions(cameras.devices, '摄像头') : <option value="default">默认摄像头</option>}</select></Field>
            <Button variant={isCameraEnabled ? 'subtle' : 'confirm'} size="md" busy={busy} disabled={!cameraAllowed || Boolean(mediaAccessIssue)} icon={isCameraEnabled ? <CameraOff aria-hidden="true" className="h-4 w-4" /> : <Camera aria-hidden="true" className="h-4 w-4" />} onClick={() => void toggleCamera()}>{isCameraEnabled ? '关闭摄像头' : '开启摄像头'}</Button>
          </div>
          {!cameraAllowed ? <p className="mt-2 text-xs leading-5 text-warn-ink">主持人已禁止此会议开启摄像头</p> : null}
        </section>

        <div className="flex flex-col gap-6">
          <section aria-labelledby="microphone-settings">
            <h3 id="microphone-settings" className="flex items-center gap-2 text-base font-semibold text-ink"><Mic aria-hidden="true" className="h-5 w-5 text-link" />麦克风</h3>
            <Field label="输入设备" className="mt-3"><select className={inputClass} value={microphoneId} disabled={busy || Boolean(mediaAccessIssue)} onChange={(event) => {
              const deviceId = event.target.value;
              setMicrophoneId(deviceId);
              void run(async () => { await room.switchActiveDevice('audioinput', deviceId, true); });
            }}>{microphones.devices.length ? deviceOptions(microphones.devices, '麦克风') : <option value="default">默认麦克风</option>}</select></Field>
            <label className="mt-3 flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-xl border border-line bg-panel-2/35 px-4">
              <span><span className="block text-sm font-medium text-ink">增强降噪</span><span className="mt-0.5 block text-xs text-ink-dim">浏览器支持时进一步抑制环境噪声</span></span>
              <input type="checkbox" className="h-4.5 w-4.5 shrink-0 accent-confirm" checked={enhancedNoise} onChange={(event) => void toggleEnhancedNoise(event.target.checked)} />
            </label>
          </section>

          <section aria-labelledby="output-settings">
            <h3 id="output-settings" className="flex items-center gap-2 text-base font-semibold text-ink"><Speaker aria-hidden="true" className="h-5 w-5 text-link" />扬声器与耳机</h3>
            <Field label="输出设备" className="mt-3"><select className={inputClass} value={outputId} disabled={!outputSupported || busy} onChange={(event) => {
              const deviceId = event.target.value;
              setOutputId(deviceId);
              void run(async () => { await room.switchActiveDevice('audiooutput', deviceId, true); });
            }}>{outputs.devices.length && outputSupported ? deviceOptions(outputs.devices, '输出设备') : <option value="default">系统默认输出</option>}</select></Field>
            {!outputSupported ? <p className="mt-2 text-xs leading-5 text-ink-dim">当前浏览器不支持选择输出设备，将使用系统默认输出。</p> : null}
          </section>
        </div>
      </div>
      {mediaAccessIssue || error ? <div className="mt-5"><ErrorText>{mediaAccessIssue || error}</ErrorText></div> : null}
    </Modal>
  );
}
