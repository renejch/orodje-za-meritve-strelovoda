import { buildXlsx } from './xlsxWriter.js';
import { downloadBlob } from './projectIO.js';

const HEADERS = ['Točka', 'Parameter 1', 'Parameter 2', 'Parameter 3', 'Parameter 4', 'Opombe'];

export function exportProjectExcel(project) {
  const points = project.symbols.filter((s) => s.type === 'point');
  const rows = points.map((p, i) => [
    p.name || `Točka ${i + 1}`,
    p.params?.[0] ?? '',
    p.params?.[1] ?? '',
    p.params?.[2] ?? '',
    p.params?.[3] ?? '',
    p.notes || '',
  ]);
  const blob = buildXlsx(HEADERS, rows);
  const name = (project.name || 'meritve').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'meritve';
  downloadBlob(blob, `${name}.xlsx`);
}
