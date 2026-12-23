// The guard trails a quick magnet slide, and the measured position drifts as the magnet rises.
// Aim along the last deliberate slide. Just before a lift, only a slide too long to be drift counts.
const DRIFT_MS = 120;
const SLIDE_PX = 60;
const LATE_SLIDE_PX = 150;

export function createLiftAim(driftMs = DRIFT_MS, slide = SLIDE_PX, lateSlide = LATE_SLIDE_PX) {
  let recent = [];
  let trail = null;
  let heading = null;

  return (target, lifted, now) => {
    if (!target) {
      recent.length = 0;
      trail = heading = null;
      return null;
    }
    const {x, y} = target;
    if (lifted) {
      const from = recent[0];
      const to = recent.findLast(point => Math.hypot(point.x - from.x, point.y - from.y) >= lateSlide);
      if (to) heading = Math.atan2(to.y - from.y, to.x - from.x);
      recent = [];
      trail = null;
      return heading;
    }
    recent.push({x, y, now});
    while (recent.length && recent[0].now <= now - driftMs) {
      const point = recent.shift();
      trail ??= point;
      if (Math.hypot(point.x - trail.x, point.y - trail.y) < slide) continue;
      heading = Math.atan2(point.y - trail.y, point.x - trail.x);
      trail = {x: point.x - Math.cos(heading) * slide, y: point.y - Math.sin(heading) * slide};
    }
    return heading;
  };
}
