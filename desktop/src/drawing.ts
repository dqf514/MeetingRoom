import type { Annotation } from './types';

export function drawAnnotations(context: CanvasRenderingContext2D, items: Annotation[], width: number, height: number) {
  for (const item of items) {
    const points = item.points.map(([x, y]) => [x * width, y * height] as const);
    context.strokeStyle = item.color;
    context.fillStyle = item.color;
    context.lineWidth = item.width;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    if (item.kind === 'pen' && points.length === 1) {
      context.beginPath();
      context.arc(points[0][0], points[0][1], item.width / 2, 0, Math.PI * 2);
      context.fill();
    } else if (item.kind === 'pen' && points.length > 1) {
      context.beginPath();
      context.moveTo(...points[0]);
      for (let index = 1; index < points.length - 1; index += 1) {
        const [x, y] = points[index];
        const [nextX, nextY] = points[index + 1];
        context.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
      }
      context.lineTo(...points[points.length - 1]);
      context.stroke();
    } else if (item.kind === 'rect' && points.length === 2) {
      context.strokeRect(points[0][0], points[0][1], points[1][0] - points[0][0], points[1][1] - points[0][1]);
    } else if (item.kind === 'ellipse' && points.length === 2) {
      context.beginPath();
      context.ellipse((points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2, Math.abs(points[1][0] - points[0][0]) / 2, Math.abs(points[1][1] - points[0][1]) / 2, 0, 0, Math.PI * 2);
      context.stroke();
    } else if (item.kind === 'text' && points.length === 1 && item.text) {
      context.font = `600 ${16 + item.width * 2}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      context.textBaseline = 'top';
      context.fillText(item.text, points[0][0], points[0][1]);
    }
  }
}
