import { listProjects, getProject, saveProject, deleteProject } from './db.js';
import { createProject, touch, parseImportedProject, DEFAULT_GRID_SIZE } from './project.js';
import { SketchCanvas } from './sketchCanvas.js';
import { SymbolLayer } from './symbols.js';
import { exportProjectExcel } from './exportExcel.js';
import { exportProjectPng } from './exportPng.js';
import { exportProjectJson, readImportedFile } from './projectIO.js';
import { showToast, formatDate } from './ui.js';

const $ = (id) => document.getElementById(id);

const screens = { home: $('screen-home'), editor: $('screen-editor') };

let currentProject = null;
let sketchCanvas = null;
let symbolLayer = null;
let saveTimer = null;
let editingPointId = null;
let editingTextId = null;
let editingGutterId = null;

// ---------- screen switching ----------

function showScreen(name) {
  screens.home.hidden = name !== 'home';
  screens.editor.hidden = name !== 'editor';
}

// ---------- autosave ----------

function scheduleSave() {
  $('save-status').textContent = 'Shranjevanje …';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 500);
}

async function flushSave() {
  if (!currentProject) return;
  clearTimeout(saveTimer);
  touch(currentProject);
  await saveProject(currentProject);
  $('save-status').textContent = 'Shranjeno';
}

// ---------- home screen ----------

async function refreshProjectList() {
  const projects = await listProjects();
  projects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const listEl = $('project-list');
  listEl.innerHTML = '';
  $('project-list-empty').style.display = projects.length ? 'none' : 'block';

  for (const p of projects) {
    const li = document.createElement('li');
    li.className = 'project-item';
    li.dataset.id = p.id;

    const info = document.createElement('div');
    info.className = 'project-item-info';
    const name = document.createElement('div');
    name.className = 'project-item-name';
    name.textContent = p.name || 'Neimenovan projekt';
    const meta = document.createElement('div');
    meta.className = 'project-item-meta';
    const pointCount = (p.symbols || []).filter((s) => s.type === 'point').length;
    meta.textContent = `${formatDate(p.updatedAt)} · ${pointCount} točk`;
    info.append(name, meta);

    const delBtn = document.createElement('button');
    delBtn.className = 'project-item-delete';
    delBtn.setAttribute('aria-label', 'Izbriši projekt');
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm(`Izbrišem projekt "${p.name}"? Tega ni mogoče razveljaviti.`)) {
        await deleteProject(p.id);
        refreshProjectList();
      }
    });

    li.append(info, delBtn);
    li.addEventListener('click', () => openProject(p.id));
    listEl.appendChild(li);
  }
}

async function openProject(id) {
  const project = await getProject(id);
  if (!project) {
    showToast('Projekta ni bilo mogoče najti.');
    return;
  }
  openProjectObject(project);
}

function openProjectObject(project) {
  currentProject = project;
  if (!(project.settings.gridSize > 0)) project.settings.gridSize = DEFAULT_GRID_SIZE;
  showScreen('editor');
  $('project-name-input').value = project.name || '';
  $('chk-grid-snap').checked = !!project.settings.snapToGrid;
  $('grid-size-slider').value = project.settings.gridSize;
  $('grid-size-value').textContent = project.settings.gridSize;
  $('save-status').textContent = 'Shranjeno';
  requestAnimationFrame(initEditorLayers);
}

function initEditorLayers() {
  if (!sketchCanvas) {
    sketchCanvas = new SketchCanvas({
      viewportEl: $('viewport'),
      canvasEl: $('plan-canvas'),
      worldEl: $('world'),
      plan: currentProject.plan,
      snapToGrid: currentProject.settings.snapToGrid,
      gridSize: currentProject.settings.gridSize,
      onChange: scheduleSave,
    });
    sketchCanvas.onEmptyTap = () => symbolLayer && symbolLayer.deselectAll();
    sketchCanvas.setPlacementInterceptor((worldPoint) => symbolLayer.tryPlaceAt(worldPoint));
  } else {
    sketchCanvas.setPlan(currentProject.plan);
    sketchCanvas.setSnapToGrid(currentProject.settings.snapToGrid);
    sketchCanvas.setGridSize(currentProject.settings.gridSize);
    sketchCanvas.resetView();
  }

  if (!symbolLayer) {
    symbolLayer = new SymbolLayer({
      layerEl: $('symbol-layer'),
      symbols: currentProject.symbols,
      getZoom: () => sketchCanvas.zoom,
      worldToScreen: (p) => sketchCanvas.worldToScreen(p),
      onChange: scheduleSave,
      onEdit: openEditorModal,
      onSelectionChange: (sym) => {
        $('btn-delete-symbol').hidden = !sym;
      },
    });
  } else {
    symbolLayer.setSymbols(currentProject.symbols);
    $('btn-delete-symbol').hidden = true;
  }

  setTool('draw');
}

async function backToHome() {
  await flushSave();
  currentProject = null;
  showScreen('home');
  refreshProjectList();
}

// ---------- toolbar ----------

function setTool(tool) {
  if (sketchCanvas) sketchCanvas.setTool(tool);
  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  });
}

function closeMenu() {
  $('menu-dropdown').hidden = true;
}

// ---------- symbol edit dispatch ----------

function openEditorModal(symbol) {
  if (symbol.type === 'point') openPointModal(symbol);
  else if (symbol.type === 'text') openTextModal(symbol);
  else if (symbol.type === 'gutter') openGutterModal(symbol);
}

// ---------- point modal ----------

function openPointModal(symbol) {
  editingPointId = symbol.id;
  $('point-name').value = symbol.name || '';
  $('point-p1').value = symbol.params?.[0] ?? '';
  $('point-p2').value = symbol.params?.[1] ?? '';
  $('point-p3').value = symbol.params?.[2] ?? '';
  $('point-p4').value = symbol.params?.[3] ?? '';
  $('point-notes').value = symbol.notes || '';
  $('point-modal').hidden = false;
  requestAnimationFrame(() => $('point-name').focus());
}

function closePointModal() {
  $('point-modal').hidden = true;
  editingPointId = null;
}

function savePointModal() {
  const symbol = symbolLayer.getById(editingPointId);
  if (symbol) {
    symbol.name = $('point-name').value.trim();
    symbol.params = [$('point-p1').value, $('point-p2').value, $('point-p3').value, $('point-p4').value];
    symbol.notes = $('point-notes').value;
    symbolLayer.render();
    scheduleSave();
  }
  closePointModal();
}

// ---------- gutter modal ----------

function openGutterModal(symbol) {
  editingGutterId = symbol.id;
  $('gutter-name').value = symbol.name || '';
  $('gutter-p1').value = symbol.params?.[0] ?? '';
  $('gutter-modal').hidden = false;
  requestAnimationFrame(() => $('gutter-name').focus());
}

function closeGutterModal() {
  $('gutter-modal').hidden = true;
  editingGutterId = null;
}

function saveGutterModal() {
  const symbol = symbolLayer.getById(editingGutterId);
  if (symbol) {
    symbol.name = $('gutter-name').value.trim();
    symbol.params = [$('gutter-p1').value];
    symbolLayer.render();
    scheduleSave();
  }
  closeGutterModal();
}

// ---------- text modal ----------

function openTextModal(symbol) {
  editingTextId = symbol.id;
  $('text-content').value = symbol.content || '';
  $('text-size-slider').value = symbol.fontSize || 16;
  $('text-size-value').textContent = symbol.fontSize || 16;
  $('text-bold').checked = !!symbol.bold;
  $('text-modal').hidden = false;
  requestAnimationFrame(() => $('text-content').focus());
}

function closeTextModal() {
  $('text-modal').hidden = true;
  editingTextId = null;
}

function saveTextModal() {
  const symbol = symbolLayer.getById(editingTextId);
  if (symbol) {
    symbol.content = $('text-content').value;
    symbol.fontSize = Number($('text-size-slider').value);
    symbol.bold = $('text-bold').checked;
    symbolLayer.render();
    scheduleSave();
  }
  closeTextModal();
}

// ---------- wiring ----------

function wireHome() {
  $('btn-new-project').addEventListener('click', () => {
    $('new-project-name').value = '';
    $('new-project-modal').hidden = false;
    requestAnimationFrame(() => $('new-project-name').focus());
  });
  $('btn-newproj-cancel').addEventListener('click', () => {
    $('new-project-modal').hidden = true;
  });
  $('btn-newproj-create').addEventListener('click', async () => {
    const name = $('new-project-name').value.trim() || 'Nov projekt';
    const project = createProject(name);
    await saveProject(project);
    $('new-project-modal').hidden = true;
    openProjectObject(project);
  });

  $('btn-import-project').addEventListener('click', () => $('input-import-project').click());
  $('input-import-project').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const obj = await readImportedFile(file);
      const project = parseImportedProject(obj);
      await saveProject(project);
      await refreshProjectList();
      showToast('Projekt uvožen.');
    } catch (err) {
      showToast(err.message || 'Uvoz ni uspel.');
    }
  });
}

function wireEditor() {
  $('btn-back-home').addEventListener('click', backToHome);

  $('project-name-input').addEventListener('input', (e) => {
    currentProject.name = e.target.value;
    scheduleSave();
  });

  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });
  $('btn-undo').addEventListener('click', () => sketchCanvas && sketchCanvas.undo());

  $('btn-zoom-in').addEventListener('click', () => sketchCanvas && sketchCanvas.zoomBy(1.25));
  $('btn-zoom-out').addEventListener('click', () => sketchCanvas && sketchCanvas.zoomBy(0.8));
  $('btn-zoom-reset').addEventListener('click', () => sketchCanvas && sketchCanvas.resetView());

  document.querySelectorAll('.symbol-btn').forEach((btn) => {
    btn.addEventListener('click', () => symbolLayer && symbolLayer.armPlacement(btn.dataset.symbolType));
  });
  $('btn-delete-symbol').addEventListener('click', () => {
    symbolLayer.deleteSelected();
    $('btn-delete-symbol').hidden = true;
  });

  $('btn-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    $('menu-dropdown').hidden = !$('menu-dropdown').hidden;
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.topbar-menu-wrap')) closeMenu();
  });

  $('btn-export-excel').addEventListener('click', () => {
    exportProjectExcel(currentProject);
    closeMenu();
    showToast('Excel datoteka izvožena.');
  });
  $('btn-export-png').addEventListener('click', async () => {
    await exportProjectPng(currentProject);
    closeMenu();
    showToast('Slika izvožena.');
  });
  $('btn-export-project').addEventListener('click', () => {
    exportProjectJson(currentProject);
    closeMenu();
    showToast('Varnostna kopija izvožena.');
  });
  $('chk-grid-snap').addEventListener('change', (e) => {
    currentProject.settings.snapToGrid = e.target.checked;
    sketchCanvas.setSnapToGrid(e.target.checked);
    scheduleSave();
  });
  $('grid-size-slider').addEventListener('input', (e) => {
    const size = Number(e.target.value);
    $('grid-size-value').textContent = size;
    currentProject.settings.gridSize = size;
    sketchCanvas.setGridSize(size);
    scheduleSave();
  });

  $('btn-point-save').addEventListener('click', savePointModal);
  $('btn-point-cancel').addEventListener('click', closePointModal);
  $('btn-point-delete').addEventListener('click', () => {
    if (editingPointId) symbolLayer.deleteById(editingPointId);
    closePointModal();
    $('btn-delete-symbol').hidden = true;
  });

  $('btn-gutter-save').addEventListener('click', saveGutterModal);
  $('btn-gutter-cancel').addEventListener('click', closeGutterModal);
  $('btn-gutter-delete').addEventListener('click', () => {
    if (editingGutterId) symbolLayer.deleteById(editingGutterId);
    closeGutterModal();
    $('btn-delete-symbol').hidden = true;
  });

  $('text-size-slider').addEventListener('input', (e) => {
    $('text-size-value').textContent = e.target.value;
  });
  $('btn-text-save').addEventListener('click', saveTextModal);
  $('btn-text-cancel').addEventListener('click', closeTextModal);
  $('btn-text-delete').addEventListener('click', () => {
    if (editingTextId) symbolLayer.deleteById(editingTextId);
    closeTextModal();
    $('btn-delete-symbol').hidden = true;
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

function init() {
  wireHome();
  wireEditor();
  registerServiceWorker();
  showScreen('home');
  refreshProjectList();
}

init();
