// Symbol layer: placement, dragging, rotation. Rendered as DOM elements
// (not canvas) so pointer hit-testing and CSS transforms come for free.
// Symbols live in world coordinates and sit inside the same CSS-transformed
// #world container as the sketch, so panning/zooming just works.

const ICONS = {
  point: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#d9534f" stroke="#7a2320" stroke-width="2"/><text x="12" y="16" font-size="11" text-anchor="middle" fill="#ffffff">M</text></svg>',
  gutter: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#000000" stroke="#000000" stroke-width="2"/></svg>',
};

const DRAG_THRESHOLD = 4; // px, below this a pointerdown+up counts as a tap
const ROTATE_SNAP_DEG = 15;
const DEFAULT_TEXT_SIZE = 16;

let uidCounter = 0;
function uid() {
  uidCounter += 1;
  return `sym_${Date.now().toString(36)}_${uidCounter}`;
}

// Symbol types that open a data-entry modal on placement/tap, rather than
// just being a draggable/rotatable marker.
function isEditableType(type) {
  return type === 'point' || type === 'text' || type === 'gutter';
}

export function createSymbol(type, x, y) {
  const base = { id: uid(), type, x, y, rotation: 0 };
  if (type === 'point') {
    return { ...base, name: '', params: ['', '', '', ''], notes: '' };
  }
  if (type === 'gutter') {
    return { ...base, name: '', params: [''] };
  }
  if (type === 'text') {
    return { ...base, content: '', fontSize: DEFAULT_TEXT_SIZE, bold: false };
  }
  return base;
}

export class SymbolLayer {
  constructor({ layerEl, symbols, getZoom, worldToScreen, onChange, onEdit, onSelectionChange }) {
    this.layerEl = layerEl;
    this.symbols = symbols; // array reference, mutated in place
    this.getZoom = getZoom;
    this.worldToScreen = worldToScreen;
    this.onChange = onChange || (() => {});
    this.onEdit = onEdit || (() => {});
    this.onSelectionChange = onSelectionChange || (() => {});

    this.elements = new Map(); // id -> el
    this.selectedId = null;
    this.armedType = null;

    this.dragState = null;
    this.rotateState = null;

    this.render();
  }

  setSymbols(symbols) {
    this.symbols = symbols;
    this.selectedId = null;
    this.render();
  }

  armPlacement(type) {
    this.armedType = this.armedType === type ? null : type;
    this._updatePaletteArmedUI();
  }

  isArmed() {
    return !!this.armedType;
  }

  tryPlaceAt(worldPoint) {
    if (!this.armedType) return false;
    const symbol = createSymbol(this.armedType, worldPoint.x, worldPoint.y);
    this.symbols.push(symbol);
    this.armedType = null;
    this._updatePaletteArmedUI();
    this.render();
    this.select(symbol.id);
    this.onChange();
    if (isEditableType(symbol.type)) this.onEdit(symbol);
    return true;
  }

  select(id) {
    this.selectedId = id;
    for (const [symId, el] of this.elements) {
      el.classList.toggle('selected', symId === id);
    }
    this.onSelectionChange(this.getSelected());
  }

  deselectAll() {
    this.select(null);
  }

  getSelected() {
    return this.symbols.find((s) => s.id === this.selectedId) || null;
  }

  deleteSelected() {
    if (!this.selectedId) return;
    this.deleteById(this.selectedId);
  }

  deleteById(id) {
    const idx = this.symbols.findIndex((s) => s.id === id);
    if (idx === -1) return;
    this.symbols.splice(idx, 1);
    if (this.selectedId === id) this.selectedId = null;
    this.render();
    this.onChange();
  }

  getById(id) {
    return this.symbols.find((s) => s.id === id) || null;
  }

  render() {
    const seen = new Set();
    for (const symbol of this.symbols) {
      seen.add(symbol.id);
      let el = this.elements.get(symbol.id);
      if (!el) {
        el = this._createElement(symbol);
        this.elements.set(symbol.id, el);
        this.layerEl.appendChild(el);
      }
      this._updateElement(el, symbol);
    }
    for (const [id, el] of this.elements) {
      if (!seen.has(id)) {
        el.remove();
        this.elements.delete(id);
      }
    }
    this._updatePaletteArmedUI();
  }

  _updatePaletteArmedUI() {
    document.querySelectorAll('.symbol-btn').forEach((btn) => {
      btn.classList.toggle('armed', btn.dataset.symbolType === this.armedType);
    });
  }

  _createElement(symbol) {
    const el = document.createElement('div');
    el.className = 'symbol';
    el.dataset.id = symbol.id;

    const icon = document.createElement('div');
    icon.className = 'symbol-icon';
    icon.innerHTML = ICONS[symbol.type] || '';

    const label = document.createElement('div');
    label.className = 'symbol-label';

    const handle = document.createElement('div');
    handle.className = 'symbol-rotate-handle';

    el.appendChild(icon);
    el.appendChild(label);
    el.appendChild(handle);

    el.addEventListener('pointerdown', (e) => this._onSymbolPointerDown(e, symbol.id));
    handle.addEventListener('pointerdown', (e) => this._onRotatePointerDown(e, symbol.id));

    return el;
  }

  _updateElement(el, symbol) {
    el.style.left = `${symbol.x}px`;
    el.style.top = `${symbol.y}px`;
    el.classList.toggle('symbol-kind-text', symbol.type === 'text');

    const content = el.querySelector('.symbol-icon');
    if (symbol.type === 'text') {
      let textEl = content.querySelector('.symbol-text-content');
      if (!textEl) {
        content.innerHTML = '';
        textEl = document.createElement('div');
        textEl.className = 'symbol-text-content';
        content.appendChild(textEl);
      }
      textEl.textContent = symbol.content || 'Besedilo';
      textEl.style.fontSize = `${symbol.fontSize || DEFAULT_TEXT_SIZE}px`;
      textEl.style.fontWeight = symbol.bold ? '700' : '400';
    } else if (!content.querySelector('svg')) {
      content.innerHTML = ICONS[symbol.type] || '';
    }
    content.style.transform = `rotate(${symbol.rotation}deg)`;

    const label = el.querySelector('.symbol-label');
    const showLabel = symbol.type === 'point' || symbol.type === 'gutter';
    const fallbackName = symbol.type === 'point' ? 'Merilna točka' : 'Žleb';
    label.textContent = showLabel ? (symbol.name || fallbackName) : '';
    label.style.display = showLabel ? '' : 'none';
    label.classList.toggle('symbol-label-red', symbol.type === 'point');
    el.classList.toggle('selected', symbol.id === this.selectedId);
  }

  _onSymbolPointerDown(e, id) {
    e.stopPropagation();
    if (e.target.closest('.symbol-rotate-handle')) return;
    const symbol = this.getById(id);
    if (!symbol) return;
    this.select(id);
    e.target.setPointerCapture(e.pointerId);

    this.dragState = {
      id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: symbol.x,
      startY: symbol.y,
      moved: false,
    };

    const move = (ev) => {
      if (!this.dragState || ev.pointerId !== this.dragState.pointerId) return;
      const zoom = this.getZoom();
      const dx = (ev.clientX - this.dragState.startClientX) / zoom;
      const dy = (ev.clientY - this.dragState.startClientY) / zoom;
      if (Math.hypot(ev.clientX - this.dragState.startClientX, ev.clientY - this.dragState.startClientY) > DRAG_THRESHOLD) {
        this.dragState.moved = true;
      }
      symbol.x = this.dragState.startX + dx;
      symbol.y = this.dragState.startY + dy;
      this._updateElement(this.elements.get(id), symbol);
    };

    const up = (ev) => {
      if (!this.dragState || ev.pointerId !== this.dragState.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const wasDrag = this.dragState.moved;
      this.dragState = null;
      if (wasDrag) {
        this.onChange();
      } else if (isEditableType(symbol.type)) {
        this.onEdit(symbol);
      }
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  _onRotatePointerDown(e, id) {
    e.stopPropagation();
    e.preventDefault();
    const symbol = this.getById(id);
    if (!symbol) return;
    this.select(id);
    e.target.setPointerCapture(e.pointerId);

    this.rotateState = { id, pointerId: e.pointerId };

    const move = (ev) => {
      if (!this.rotateState || ev.pointerId !== this.rotateState.pointerId) return;
      const center = this.worldToScreen({ x: symbol.x, y: symbol.y });
      const angle = (Math.atan2(ev.clientY - center.y, ev.clientX - center.x) * 180) / Math.PI + 90;
      let snapped = Math.round(angle / ROTATE_SNAP_DEG) * ROTATE_SNAP_DEG;
      snapped = ((snapped % 360) + 360) % 360;
      symbol.rotation = snapped;
      this._updateElement(this.elements.get(id), symbol);
    };

    const up = (ev) => {
      if (!this.rotateState || ev.pointerId !== this.rotateState.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      this.rotateState = null;
      this.onChange();
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
}
