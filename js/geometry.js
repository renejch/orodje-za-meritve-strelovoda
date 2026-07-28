// Geometry helpers for turning a freehand stroke into a small set of clean,
// axis-snapped (or 45°-snapped) line segments that connect to the existing plan.
// Pure geometric cleanup only -- no wall/door/object recognition.

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Ramer-Douglas-Peucker line simplification.
export function rdpSimplify(points, epsilon) {
  if (points.length < 3) return points.slice();

  const first = points[0];
  const last = points[points.length - 1];
  let maxDist = -1;
  let index = -1;

  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const len = Math.hypot(dx, dy);

  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    let d;
    if (len === 0) {
      d = dist(p, first);
    } else {
      d = Math.abs(dy * p.x - dx * p.y + last.x * first.y - last.y * first.x) / len;
    }
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function normalizeAngle(rad) {
  const twoPi = Math.PI * 2;
  let a = rad % twoPi;
  if (a < 0) a += twoPi;
  return a;
}

// Walk the simplified polyline and snap each segment's direction to the
// nearest multiple of incrementDeg, chaining from the (fixed) first vertex
// so the polyline stays connected.
export function snapAngleChain(points, incrementDeg) {
  if (points.length < 2) return points.slice();
  const incRad = (incrementDeg * Math.PI) / 180;
  const out = [{ x: points[0].x, y: points[0].y }];

  for (let i = 1; i < points.length; i++) {
    const prev = out[i - 1];
    const raw = points[i];
    const length = dist(prev, raw);
    if (length < 1e-6) {
      out.push({ x: prev.x, y: prev.y });
      continue;
    }
    const angle = normalizeAngle(Math.atan2(raw.y - prev.y, raw.x - prev.x));
    const snapped = Math.round(angle / incRad) * incRad;
    out.push({
      x: prev.x + Math.cos(snapped) * length,
      y: prev.y + Math.sin(snapped) * length,
    });
  }
  return out;
}

// Drop segments that ended up shorter than minLength (jitter at stroke ends).
export function dropShortSegments(points, minLength) {
  if (points.length < 2) return points.slice();
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (dist(out[out.length - 1], points[i]) >= minLength) {
      out.push(points[i]);
    }
  }
  if (out.length < 2) return [points[0], points[points.length - 1]];
  return out;
}

export function collectEndpoints(segments) {
  const pts = [];
  for (const s of segments) {
    pts.push({ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 });
  }
  return pts;
}

export function snapToNearest(point, candidates, threshold) {
  let best = null;
  let bestDist = threshold;
  for (const c of candidates) {
    const d = dist(point, c);
    if (d <= bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best ? { x: best.x, y: best.y } : point;
}

const DEFAULTS = {
  simplifyEpsilon: 6,
  minSegmentLength: 10,
  endpointSnapDistance: 16,
};

// Full pipeline: raw stroke points -> clean segments to merge into the plan.
// existingSegments is used so new strokes snap onto the corners/endpoints
// already present in the plan.
export function straightenStroke(rawPoints, existingSegments, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  if (rawPoints.length < 2) return [];

  let pts = rdpSimplify(rawPoints, o.simplifyEpsilon);
  // Drop noise vertices *before* angle-snapping, not after: snapping each
  // segment of the chain independently means the segment that replaces a
  // dropped short hop is never re-snapped itself, which can leave a
  // non-axis-aligned sliver in the final result even with diagonals off.
  pts = dropShortSegments(pts, o.minSegmentLength);
  pts = snapAngleChain(pts, o.angleIncrementDeg);

  if (pts.length < 2) return [];

  // Snap endpoints onto existing geometry (and onto each other as we go),
  // so corners close up cleanly.
  const existingPts = collectEndpoints(existingSegments);
  const snapped = pts.map((p) => ({ ...p }));

  for (let i = 0; i < snapped.length; i++) {
    const candidates = existingPts.concat(snapped.slice(0, i));
    snapped[i] = snapToNearest(snapped[i], candidates, o.endpointSnapDistance);
  }

  const segments = [];
  for (let i = 1; i < snapped.length; i++) {
    const a = snapped[i - 1];
    const b = snapped[i];
    if (dist(a, b) < 1) continue;
    segments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  return segments;
}
