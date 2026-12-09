import type { Meeting, RecordingStatus } from '../api/types';
import type { BadgeTone } from '../components/ui';

export function meetingStatusMeta(status: Meeting['status']): { tone: BadgeTone; label: string } {
  switch (status) {
    case 'active':
      return { tone: 'ok', label: '进行中' };
    case 'scheduled':
      return { tone: 'info', label: '未开始' };
    case 'ended':
      return { tone: 'muted', label: '已结束' };
    default:
      return { tone: 'muted', label: status };
  }
}

export function recordingStatusMeta(status: RecordingStatus): { tone: BadgeTone; label: string } {
  switch (status) {
    case 'starting':
      return { tone: 'warn', label: '启动中' };
    case 'active':
      return { tone: 'ok', label: '录制中' };
    case 'completed':
      return { tone: 'info', label: '已完成' };
    case 'failed':
      return { tone: 'danger', label: '失败' };
    case 'aborted':
      return { tone: 'muted', label: '已中止' };
    default:
      return { tone: 'muted', label: status };
  }
}
