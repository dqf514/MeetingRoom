import { FileText } from 'lucide-react';
import type { MeetingActivity } from '../api/types';
import { formatBytes } from '../lib/format';

export function AttachmentView({ activity }: { activity: MeetingActivity }) {
  if (activity.kind !== 'chat_file') return null;
  const url = typeof activity.payload.download_url === 'string' ? activity.payload.download_url : '';
  if (!url) return null;
  const name = String(activity.payload.file_name || '会议附件');
  const mimeType = String(activity.payload.mime_type || '');
  const isImage = mimeType.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(name);
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex max-w-full flex-col items-start gap-2 rounded-lg border border-line bg-bg p-2 text-xs text-link outline-none focus-visible:ring-2 focus-visible:ring-focus" title="查看原始附件">
      {isImage ? <img src={url} alt={name} className="max-h-48 max-w-full rounded-md object-contain" loading="lazy" /> : <FileText aria-hidden="true" className="h-5 w-5" />}
      <span className="break-all underline underline-offset-2">{name}</span>
      <span className="text-ink-faint">{formatBytes(activity.payload.file_size as number | null)} · 查看原图</span>
    </a>
  );
}
