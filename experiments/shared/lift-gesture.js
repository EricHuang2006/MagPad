const DOWN_MS = 90;
const LIFT_MS = 65;

export function createLiftGesture() {
  let downSince;
  let liftSince;
  let armed = false;

  function reset() {
    downSince = liftSince = undefined;
    armed = false;
  }

  return {
    reset,
    update(pad, now) {
      if (!pad?.tracking(now)) {
        reset();
        return false;
      }
      if (!pad.lifted(now)) {
        downSince ??= now;
        liftSince = undefined;
        if (now - downSince >= DOWN_MS) armed = true;
        return false;
      }
      downSince = undefined;
      if (!armed) return false;
      liftSince ??= now;
      if (now - liftSince < LIFT_MS) return false;
      armed = false;
      return true;
    },
  };
}
