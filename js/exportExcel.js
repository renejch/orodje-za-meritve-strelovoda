import { buildXlsx } from './xlsxWriter.js';
import { downloadBlob } from './projectIO.js';

const POINT_HEADERS = ['Točka', 'Parameter 1', 'Parameter 2', 'Parameter 3', 'Parameter 4', 'Opombe'];
const GUTTER_HEADERS = ['Žleb', 'Parameter 1'];

export function exportProjectExcel(project) {
  const points = project.symbols.filter((s) => s.type === 'point');
  const pointRows = points.map((p, i) => [
    p.name || `Točka ${i + 1}`,
    p.params?.[0] ?? '',
    p.params?.[1] ?? '',
    p.params?.[2] ?? '',
    p.params?.[3] ?? '',
    p.notes || '',
  ]);

  const gutters = project.symbols.filter((s) => s.type === 'gutter');
  const gutterRows = gutters.map((g, i) => [
    g.name || `Žleb ${i + 1}`,
    g.params?.[0] ?? '',
  ]);

  const blob = buildXlsx([
    { name: 'Meritve', headers: POINT_HEADERS, rows: pointRows },
    { name: 'Žlebovi', headers: GUTTER_HEADERS, rows: gutterRows },
  ]);
  const name = (project.name || 'meritve').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'meritve';
  downloadBlob(blob, `${name}.xlsx`);
}
