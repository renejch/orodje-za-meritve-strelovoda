import { straightenStroke, dist } from './geometry.js';

const WALL_COLOR = '#dfe6ee';
const WALL_WIDTH = 4;
const DRAFT_COLOR = 'rgba(61,139,253,0.85)';
const DRAFT_WIDTH = 3;
const CORNER_RADIUS = 3;
const ERASE_HIT_RADIUS = 14;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 6;
const HISTORY_LIMIT = 60;
const GRID_COLOR = 'rgba(255,255,255,0.14)';
const GRID_MAX_LINES = 400; // safety cap so a tiny grid size + zoomed-out view can't flood the canvas

export class SketchCanvas {
  constructor({ viewportEl, canvasEl, worldEl, plan, allowDiagonal, snapToGrid, gridSize, onChange }) {
    this.viewportEl = viewportEl;
    this.canvasEl = canvasEl;
    this.worldEl = worldEl;
    this.ctx = canvasEl.getContext('2d');
    this.plan = plan; // { segments: [{x1,y1,x2,y2}, ...] }
    this.allowDiagonal = allowDiagonal;
    this.snapToGrid = !!snapToGrid;
    this.gridSize = gridSize > 0 ? gridSize : 20;
    this.onChange = onChange || (() => {});

    this.tool = 'draw';
    this.pan = { x: 0, y: 0 };
    this.zoom = 1;
    this.dpr = Math.max(1, window.devicePixelRatio || 1);

    this.activePointers = new Map(); // pointerId -> {x,y} in screen coords
    this.pinchStartDist = null;
    this.pinchStartZoom = null;
    this.pinchStartMid = null;
    this.panStart = null;

    this.drawing = false;
    this.currentStroke = [];
    this.erasing = false;

    this.history = [];

    this._bind();
    this._resizeToViewport();
    this.resetView();

    this.resizeObserver = new ResizeObserver(() => {
      this._resizeToViewport();
      this.render();
    });
    this.resizeObserver.observe(this.viewportEl);
  }

  setTool(tool) {
    this.tool = tool;
    this.currentStroke = [];
    this.drawing = false;
  }

  setAllowDiagonal(v) {
    this.allowDiagonal = v;
  }

  setSnapToGrid(v) {
    this.snapToGrid = v;
    this.render();
  }

  setGridSize(size) {
    this.gridSize = size > 0 ? size : 20;
    if (this.snapToGrid) this.render();
  }

  _snapPoint(p) {
    if (!this.snapToGrid) return p;
    const g = this.gridSize;
    return { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g };
  }

  setPlan(plan) {
    this.plan = plan;
    this.history = [];
    this.render();
  }

  // fn(worldPoint) -> true if it consumed the tap (e.g. placed a symbol),
  // in which case the normal draw/erase/pan handling is skipped.
  setPlacementInterceptor(fn) {
    this.placementInterceptor = fn;
  }

  worldToScreen(worldPoint) {
    return { x: this.pan.x + worldPoint.x * this.zoom, y: this.pan.y + worldPoint.y * this.zoom };
  }

  resetView() {
    const rect = this.viewportEl.getBoundingClientRect();
    this.zoom = 1;
    this.pan = { x: rect.width / 2, y: rect.height / 2 };
    this._applyWorldTransform();
    this.render();
  }

  zoomBy(factor, centerScreen) {
    const rect = this.viewportEl.getBoundingClientRect();
    const cx = centerScreen ? centerScreen.x : rect.width / 2;
    const cy = centerScreen ? centerScreen.y : rect.height / 2;
    const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
    const worldBefore = this._screenToWorldRaw(cx, cy);
    this.zoom = newZoom;
    const worldAfterX = (cx - this.pan.x) / this.zoom;
    const worldAfterY = (cy - this.pan.y) / this.zoom;
    this.pan.x += (worldAfterX - worldBefore.x) * this.zoom;
    this.pan.y += (worldAfterY - worldBefore.y) * this.zoom;
    this._applyWorldTransform();
    this.render();
  }

  undo() {
    const prev = this.history.pop();
    if (!prev) return false;
    this.plan.segments = prev;
    this.render();
    this.onChange();
    return true;
  }

  _pushHistory() {
    this.history.push(this.plan.segments.map((s) => ({ ...s })));
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  _resizeToViewport() {
    const rect = this.viewportEl.getBoundingClientRect();
    this.canvasEl.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvasEl.height = Math.max(1, Math.round(rect.height * this.dpr));
  }

  _applyWorldTransform() {
    this.worldEl.style.transform = `translate(${this.pan.x}px, ${this.pan.y}px) scale(${this.zoom})`;
  }

  _screenToWorldRaw(sx, sy) {
    return { x: (sx - this.pan.x) / this.zoom, y: (sy - this.pan.y) / this.zoom };
  }

  screenToWorld(clientX, clientY) {
    const rect = this.viewportEl.getBoundingClientRect();
    return this._screenToWorldRaw(clientX - rect.left, clientY - rect.top);
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(
      this.dpr * this.zoom, 0, 0, this.dpr * this.zoom,
      this.pan.x * this.dpr, this.pan.y * this.dpr
    );

    if (this.snapToGrid) this._renderGrid();

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.strokeStyle = WALL_COLOR;
    ctx.lineWidth = WALL_WIDTH;
    for (const seg of this.plan.segments) {
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();
    }

    ctx.fillStyle = WALL_COLOR;
    for (const p of this._cornerPoints()) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, CORNER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.drawing && this.currentStroke.length > 1) {
      ctx.strokeStyle = DRAFT_COLOR;
      ctx.lineWidth = DRAFT_WIDTH;
      ctx.beginPath();
      ctx.moveTo(this.currentStroke[0].x, this.currentStroke[0].y);
      for (let i = 1; i < this.currentStroke.length; i++) {
        ctx.lineTo(this.currentStroke[i].x, this.currentStroke[i].y);
      }
      ctx.stroke();
    }
  }

  _renderGrid() {
    const ctx = this.ctx;
    const rect = this.viewportEl.getBoundingClientRect();
    const g = this.gridSize;

    const worldLeft = -this.pan.x / this.zoom;
    const worldRight = (rect.width - this.pan.x) / this.zoom;
    const worldTop = -this.pan.y / this.zoom;
    const worldBottom = (rect.height - this.pan.y) / this.zoom;

    const colCount = Math.ceil((worldRight - worldLeft) / g);
    const rowCount = Math.ceil((worldBottom - worldTop) / g);
    if (colCount + rowCount > GRID_MAX_LINES || colCount < 0 || rowCount < 0) return;

    ctx.strokeStyle = GRID_COLOR;
    ctx.lineWidth = 1 / this.zoom;
    ctx.beginPath();
    const startX = Math.floor(worldLeft / g) * g;
    for (let x = startX; x <= worldRight; x += g) {
      ctx.moveTo(x, worldTop);
      ctx.lineTo(x, worldBottom);
    }
    const startY = Math.floor(worldTop / g) * g;
    for (let y = startY; y <= worldBottom; y += g) {
      ctx.moveTo(worldLeft, y);
      ctx.lineTo(worldRight, y);
    }
    ctx.stroke();
  }

  _cornerPoints() {
    const pts = [];
    for (const s of this.plan.segments) pts.push({ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 });
    return pts;
  }

  _bind() {
    const el = this.viewportEl;
    el.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    el.addEventListener('pointermove', (e) => this._onPointerMove(e));
    el.addEventListener('pointerup', (e) => this._onPointerUp(e));
    el.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    el.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
  }

  _onWheel(e) {
    e.preventDefault();
    const rect = this.viewportEl.getBoundingClientRect();
    const center = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.zoomBy(factor, center);
  }

  _onPointerDown(e) {
    if (e.target.closest('.symbol')) return; // let symbols.js handle it

    if (this.placementInterceptor && this.activePointers.size === 0) {
      const world = this.screenToWorld(e.clientX, e.clientY);
      if (this.placementInterceptor(world)) return;
    }

    if (this.onEmptyTap && this.activePointers.size === 0) this.onEmptyTap();

    this.viewportEl.setPointerCapture(e.pointerId);
    const rect = this.viewportEl.getBoundingClientRect();
    this.activePointers.set(e.pointerId, { x: e.clientX - rect.left, y: e.clientY - rect.top });

    if (this.activePointers.size === 2) {
      this.drawing = false;
      this.currentStroke = [];
      this.erasing = false;
      const pts = [...this.activePointers.values()];
      this.pinchStartDist = dist(pts[0], pts[1]);
      this.pinchStartZoom = this.zoom;
      this.pinchStartMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      this.panStart = { pan: { ...this.pan }, mid: this.pinchStartMid };
      return;
    }

    if (this.activePointers.size > 2) return;

    if (this.tool === 'draw') {
      this.drawing = true;
      const world = this._snapPoint(this.screenToWorld(e.clientX, e.clientY));
      this.currentStroke = [world];
    } else if (this.tool === 'erase') {
      this.erasing = true;
      this._pushHistory();
      this._eraseNear(e.clientX, e.clientY);
    } else {
      this.panStart = { pan: { ...this.pan }, screen: { x: e.clientX, y: e.clientY } };
    }
  }

  _onPointerMove(e) {
    if (!this.activePointers.has(e.pointerId)) return;
    const rect = this.viewportEl.getBoundingClientRect();
    this.activePointers.set(e.pointerId, { x: e.clientX - rect.left, y: e.clientY - rect.top });

    if (this.activePointers.size === 2 && this.pinchStartDist) {
      const pts = [...this.activePointers.values()];
      const d = dist(pts[0], pts[1]);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.pinchStartZoom * (d / this.pinchStartDist)));
      this.zoom = newZoom;
      this.pan.x = this.panStart.pan.x + (mid.x - this.panStart.mid.x);
      this.pan.y = this.panStart.pan.y + (mid.y - this.panStart.mid.y);
      this._applyWorldTransform();
      this.render();
      return;
    }

    if (this.drawing && this.tool === 'draw') {
      const world = this._snapPoint(this.screenToWorld(e.clientX, e.clientY));
      const last = this.currentStroke[this.currentStroke.length - 1];
      if (!last || dist(last, world) > 1.5 / this.zoom) {
        this.currentStroke.push(world);
        this.render();
      }
    } else if (this.erasing && this.tool === 'erase') {
      this._eraseNear(e.clientX, e.clientY);
    } else if (this.tool === 'move' && this.panStart && this.activePointers.size === 1) {
      this.pan.x = this.panStart.pan.x + (e.clientX - this.panStart.screen.x);
      this.pan.y = this.panStart.pan.y + (e.clientY - this.panStart.screen.y);
      this._applyWorldTransform();
      this.render();
    }
  }

  _onPointerUp(e) {
    this.activePointers.delete(e.pointerId);
    if (this.viewportEl.hasPointerCapture?.(e.pointerId)) {
      this.viewportEl.releasePointerCapture(e.pointerId);
    }

    if (this.activePointers.size < 2) {
      this.pinchStartDist = null;
    }

    if (this.drawing && this.activePointers.size === 0) {
      this.drawing = false;
      if (this.currentStroke.length > 1) {
        this._pushHistory();
        const newSegments = straightenStroke(this.currentStroke, this.plan.segments, {
          angleIncrementDeg: this.allowDiagonal ? 45 : 90,
        });
        if (newSegments.length) {
          this.plan.segments.push(...newSegments);
          this.onChange();
        } else {
          this.history.pop();
        }
      }
      this.currentStroke = [];
      this.render();
    }

    if (this.erasing && this.activePointers.size === 0) {
      this.erasing = false;
    }

    this.panStart = null;
  }

  _eraseNear(clientX, clientY) {
    const world = this.screenToWorld(clientX, clientY);
    const threshold = ERASE_HIT_RADIUS / this.zoom;
    const before = this.plan.segments.length;
    this.plan.segments = this.plan.segments.filter((s) => segmentDistance(world, s) > threshold);
    if (this.plan.segments.length !== before) {
      this.render();
      this.onChange();
    }
  }
}

function segmentDistance(p, seg) {
  const { x1, y1, x2, y2 } = seg;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - x1, p.y - y1);
  let t = ((p.x - x1) * dx + (p.y - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}
