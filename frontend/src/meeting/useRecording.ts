import { useCallback, useEffect, useRef, useState } from 'react';
import { listMeetingRecordings, startRecording, stopRecording } from '../api/endpoints';
import type { Recording } from '../api/types';
import { describeError } from '../lib/errors';
import { secondsSince } from '../lib/format';

const ACTIVE: Recording['status'][] = ['starting', 'active'];

export function isRecordingLive(recording: Recording | null): boolean {
  return Boolean(recording && ACTIVE.includes(recording.status));
}

export function useRecording(code: string, hostToken: string, enabled: boolean) {
  const [recording, setRecording] = useState<Recording | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled || !hostToken) return;
    try {
      const page = await listMeetingRecordings(code, hostToken);
      if (!aliveRef.current) return;
      const items = page.items ?? [];
      const live = items.find((item) => ACTIVE.includes(item.status));
      setRecording(live ?? items[0] ?? null);
      setError('');
    } catch (err) {
      if (!aliveRef.current) return;
      setError(describeError(err));
    }
  }, [code, enabled, hostToken]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /* poll while a recording is starting/active */
  useEffect(() => {
    if (!isRecordingLive(recording)) return;
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(timer);
  }, [recording, refresh]);

  /* elapsed ticker */
  useEffect(() => {
    if (!isRecordingLive(recording)) {
      setElapsed(recording?.duration_sec ?? 0);
      return;
    }
    const tick = () => setElapsed(secondsSince(recording?.started_at));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  const start = useCallback(
    async (layout?: string) => {
      if (!hostToken) {
        setError('缺少主持人令牌，无法开始录制');
        return;
      }
      setBusy(true);
      setError('');
      try {
        const rec = await startRecording(code, hostToken, layout);
        if (aliveRef.current) setRecording(rec);
      } catch (err) {
        if (aliveRef.current) setError(describeError(err));
      } finally {
        if (aliveRef.current) setBusy(false);
      }
    },
    [code, hostToken],
  );

  const stop = useCallback(async () => {
    if (!recording || !hostToken) return;
    setBusy(true);
    setError('');
    try {
      const rec = await stopRecording(recording.id, hostToken);
      if (aliveRef.current) setRecording(rec);
    } catch (err) {
      if (aliveRef.current) setError(describeError(err));
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }, [recording, hostToken]);

  const clearError = useCallback(() => setError(''), []);

  return { recording, busy, error, elapsed, start, stop, refresh, clearError };
}
