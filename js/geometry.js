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

// Like collectEndpoints, but keeps a pointer back to which segment/end each
// point came from, so a weld pass can push a corrected coordinate back onto
// the original plan geometry, not just onto the new stroke.
function collectEndpointRefs(segments) {
  const refs = [];
  segments.forEach((s, segIndex) => {
    refs.push({ x: s.x1, y: s.y1, segIndex, end: 1 });
    refs.push({ x: s.x2, y: s.y2, segIndex, end: 2 });
  });
  return refs;
}

// Projects `point` onto a ray from `anchor` at the nearest multiple of
// incrementDeg (measuring the offset's own angle, not any prior direction).
// Used for the "hold Shift while drawing" live constraint: the anchor is the
// stroke's last committed point, and the point being dragged is pinned to
// the nearest horizontal/vertical/diagonal ray from it. Projecting (rather
// than just re-pointing the same distance along the snapped ray) means
// moving the mouse perpendicular to the locked direction doesn't change the
// result, which is what makes the lock feel stable.
export function constrainToAngle(anchor, point, incrementDeg) {
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  if (dx === 0 && dy === 0) return { x: anchor.x, y: anchor.y };
  const incRad = (incrementDeg * Math.PI) / 180;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / incRad) * incRad;
  const dirX = Math.cos(snapped);
  const dirY = Math.sin(snapped);
  const projLen = dx * dirX + dy * dirY;
  return { x: anchor.x + dirX * projLen, y: anchor.y + dirY * projLen };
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
  // Max off-axis wobble (world units) between two *existing* points that a
  // new axis-aligned connecting segment is allowed to iron out. Bridging two
  // vertical walls whose endpoints are a few px off in height should end up
  // truly horizontal, not carry that few-px slope through.
  weldTolerance: 16,
};

// Full pipeline: raw stroke points -> clean segments to merge into the plan.
// existingSegments is used so new strokes snap onto the corners/endpoints
// already present in the plan. May also adjust existingSegments in place
// (see the weld pass below) -- only ever by amounts within weldTolerance.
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
  const existingRefs = collectEndpointRefs(existingSegments);
  const existingPts = existingRefs.map((r) => ({ x: r.x, y: r.y }));
  const snapped = pts.map((p) => ({ ...p }));
  const matchedRefs = snapped.map(() => []);

  for (let i = 0; i < snapped.length; i++) {
    const candidates = existingPts.concat(snapped.slice(0, i));
    snapped[i] = snapToNearest(snapped[i], candidates, o.endpointSnapDistance);
    // Whatever it landed on, note every existing segment endpoint that
    // already sits at that exact spot (a shared corner has one ref per
    // segment touching it), so a weld can push a correction back to all of
    // them at once.
    matchedRefs[i] = existingRefs.filter((r) => dist(r, snapped[i]) < 0.5);
  }

  // Weld pass: a new segment that is *almost* but not quite axis-aligned,
  // because its two ends independently snapped onto two different existing
  // points that differ slightly off-axis, gets straightened -- and that
  // correction is pushed back onto the existing geometry it touched, so the
  // result stays gap-free instead of just moving the slope onto the plan.
  const weldActions = [];
  for (let i = 1; i < snapped.length; i++) {
    const a = snapped[i - 1];
    const b = snapped[i];
    if (matchedRefs[i - 1].length === 0 || matchedRefs[i].length === 0) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) > Math.abs(dy) && dy !== 0 && Math.abs(dy) <= o.weldTolerance) {
      const targetY = (a.y + b.y) / 2;
      a.y = targetY;
      b.y = targetY;
      weldActions.push({ refs: matchedRefs[i - 1], axis: 'y', value: targetY });
      weldActions.push({ refs: matchedRefs[i], axis: 'y', value: targetY });
    } else if (Math.abs(dy) > Math.abs(dx) && dx !== 0 && Math.abs(dx) <= o.weldTolerance) {
      const targetX = (a.x + b.x) / 2;
      a.x = targetX;
      b.x = targetX;
      weldActions.push({ refs: matchedRefs[i - 1], axis: 'x', value: targetX });
      weldActions.push({ refs: matchedRefs[i], axis: 'x', value: targetX });
    }
  }

  const segments = [];
  for (let i = 1; i < snapped.length; i++) {
    const a = snapped[i - 1];
    const b = snapped[i];
    if (dist(a, b) < 1) continue;
    segments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }

  // Only actually touch the plan's existing segments once we know this
  // stroke is producing a real result -- a discarded/degenerate stroke
  // should leave existingSegments untouched.
  if (segments.length) {
    for (const action of weldActions) {
      for (const ref of action.refs) {
        existingSegments[ref.segIndex][`${action.axis}${ref.end}`] = action.value;
      }
    }
  }

  return segments;
}
