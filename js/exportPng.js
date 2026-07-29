import { downloadBlob } from './projectIO.js';

const PADDING = 60;
const SCALE = 2;
const WALL_COLOR = '#1c2733';
const WALL_WIDTH = 4;
const POINT_FILL = '#d9534f';
const POINT_STROKE = '#7a2320';
const POINT_LABEL_COLOR = '#c0342f';
const GUTTER_FILL = '#7fa8c9';
const GUTTER_STROKE = '#1c3c57';

function computeBounds(plan, symbols) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const consider = (x, y) => {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  };
  for (const s of plan.segments) { consider(s.x1, s.y1); consider(s.x2, s.y2); }
  for (const s of symbols) {
    if (s.type === 'text') {
      const fontSize = s.fontSize || 16;
      const lines = (s.content || 'Besedilo').split('\n');
      const maxLineLen = Math.max(...lines.map((l) => l.length), 1);
      const halfW = (maxLineLen * fontSize * 0.6) / 2 + 4;
      const halfH = (lines.length * fontSize * 1.15) / 2 + 4;
      consider(s.x - halfW, s.y - halfH);
      consider(s.x + halfW, s.y + halfH);
    } else {
      consider(s.x - 20, s.y - 20); consider(s.x + 20, s.y + 30);
    }
  }
  if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 400, maxY: 300 };
  return { minX, minY, maxX, maxY };
}

export function renderProjectToCanvas(project) {
  const bounds = computeBounds(project.plan, project.symbols);
  const w = Math.max(1, bounds.maxX - bounds.minX + PADDING * 2);
  const h = Math.max(1, bounds.maxY - bounds.minY + PADDING * 2);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * SCALE);
  canvas.height = Math.round(h * SCALE);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const offsetX = -bounds.minX + PADDING;
  const offsetY = -bounds.minY + PADDING;
  ctx.setTransform(SCALE, 0, 0, SCALE, offsetX * SCALE, offsetY * SCALE);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = WALL_COLOR;
  ctx.lineWidth = WALL_WIDTH;
  for (const seg of project.plan.segments) {
    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1);
    ctx.lineTo(seg.x2, seg.y2);
    ctx.stroke();
  }
  ctx.fillStyle = WALL_COLOR;
  for (const seg of project.plan.segments) {
    ctx.beginPath(); ctx.arc(seg.x1, seg.y1, 3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(seg.x2, seg.y2, 3, 0, Math.PI * 2); ctx.fill();
  }

  ctx.font = '12px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  ctx.textAlign = 'center';
  for (const s of project.symbols) {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate((s.rotation || 0) * Math.PI / 180);
    if (s.type === 'point') {
      ctx.fillStyle = POINT_FILL;
      ctx.strokeStyle = POINT_STROKE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (s.type === 'gutter') {
      ctx.fillStyle = GUTTER_FILL;
      ctx.strokeStyle = GUTTER_STROKE;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-13, -3, 26, 6, 2);
      ctx.fill();
      ctx.stroke();
    } else if (s.type === 'text') {
      const fontSize = s.fontSize || 16;
      ctx.font = `${s.bold ? 'bold ' : ''}${fontSize}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
      ctx.fillStyle = '#000000';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = (s.content || 'Besedilo').split('\n');
      const lineHeight = fontSize * 1.15;
      const startY = -((lines.length - 1) * lineHeight) / 2;
      lines.forEach((line, i) => ctx.fillText(line, 0, startY + i * lineHeight));
    }
    ctx.restore();

    if (s.type === 'point' && s.name) {
      ctx.fillStyle = POINT_LABEL_COLOR;
      ctx.fillText(s.name, s.x, s.y + 24);
    }
  }

  return canvas;
}

export async function exportProjectPng(project) {
  const canvas = renderProjectToCanvas(project);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const name = (project.name || 'nacrt').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'nacrt';
  downloadBlob(blob, `${name}.png`);
}
