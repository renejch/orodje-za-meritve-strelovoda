// Project data model helpers.

export const DEFAULT_GRID_SIZE = 20;

let uidCounter = 0;
function uid() {
  uidCounter += 1;
  return `proj_${Date.now().toString(36)}_${uidCounter}`;
}

export function createProject(name) {
  const now = new Date().toISOString();
  return {
    id: uid(),
    schema: 1,
    name: name || 'Nov projekt',
    createdAt: now,
    updatedAt: now,
    settings: { allowDiagonal: false, snapToGrid: false, gridSize: DEFAULT_GRID_SIZE },
    plan: { segments: [] },
    symbols: [],
  };
}

export function touch(project) {
  project.updatedAt = new Date().toISOString();
  return project;
}

// Validate/normalize a plain object coming from an imported .json backup.
// Assigns a fresh id so importing doesn't collide with an existing project.
export function parseImportedProject(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('Neveljavna datoteka projekta.');
  if (!Array.isArray(obj.symbols) || !obj.plan || !Array.isArray(obj.plan.segments)) {
    throw new Error('Datoteka ne vsebuje veljavnih podatkov projekta.');
  }
  const now = new Date().toISOString();
  return {
    id: uid(),
    schema: 1,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : 'Uvožen projekt',
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: now,
    settings: {
      allowDiagonal: !!(obj.settings && obj.settings.allowDiagonal),
      snapToGrid: !!(obj.settings && obj.settings.snapToGrid),
      gridSize: (obj.settings && obj.settings.gridSize > 0) ? obj.settings.gridSize : DEFAULT_GRID_SIZE,
    },
    plan: { segments: obj.plan.segments.filter(isValidSegment) },
    symbols: obj.symbols.filter(isValidSymbol),
  };
}

function isValidSegment(s) {
  return s && ['x1', 'y1', 'x2', 'y2'].every((k) => typeof s[k] === 'number');
}

function isValidSymbol(s) {
  return s && typeof s.id === 'string' && typeof s.type === 'string'
    && typeof s.x === 'number' && typeof s.y === 'number';
}
