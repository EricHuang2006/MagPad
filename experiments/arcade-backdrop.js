const FRAME_INTERVAL_MS = 1000 / 30;

export async function startBackdrop() {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  if (reducedMotion.matches) return;

  const backdrop = document.querySelector('.arcade-backdrop');
  const riverCanvas = document.querySelector('#river-backdrop');
  const motionButton = document.querySelector('#backdrop-motion');
  const riverBoat = {d: 292, lateral: -1.5, speed: 0, turn: 0};
  let drawRiver;
  let drawRink;
  try {
    const [{createScene}, {renderer}, {W, STEP, match, step}] = await Promise.all([
      import('./river-run/src/scene.js'),
      import('./brick-rink/paint.js'),
      import('./brick-rink/match.js'),
    ]);
    const renderRiver = createScene(riverCanvas, {orbit: true});
    renderRiver(riverBoat, 0, 0);
    let riverClock = 0;
    drawRiver = dt => {
      riverClock += dt;
      renderRiver(riverBoat, riverClock, dt);
    };

    const renderRink = renderer(document.querySelector('#rink-backdrop'));
    let demo = match();
    let carry = 0;
    drawRink = dt => {
      carry += dt;
      while (carry >= STEP) {
        const puck = demo.pucks[0];
        const target = {x: puck.x < W / 2 ? puck.x - 37 : W * .24, y: puck.y};
        step(demo, target, STEP);
        if (demo.winner !== null) demo = match();
        carry -= STEP;
      }
      renderRink(demo, demo.events.splice(0), dt, true);
    };
  } catch (error) {
    console.warn('Could not start the animated arcade background.', error);
    return;
  }

  const scenes = [
    {name: 'river', duration: 32, draw: drawRiver},
    {name: 'rink', duration: 11, draw: drawRink},
  ];
  let sceneIndex = 0;
  let sceneTime = 0;
  let paused = false;
  let contextLost = false;
  let frame = 0;
  let last = performance.now();
  backdrop.dataset.scene = 'river';
  motionButton.hidden = false;

  function animate(now) {
    const elapsed = now - last;
    if (elapsed >= FRAME_INTERVAL_MS - 2) {
      last = now;
      sceneTime += elapsed / 1000;
      if (sceneTime >= scenes[sceneIndex].duration) {
        sceneIndex = (sceneIndex + 1) % scenes.length;
        sceneTime = 0;
      }
      const scene = scenes[sceneIndex];
      scene.draw(Math.min(.1, elapsed / 1000));
      if (backdrop.dataset.scene !== scene.name) backdrop.dataset.scene = scene.name;
    }
    frame = requestAnimationFrame(animate);
  }

  function updatePlayback() {
    cancelAnimationFrame(frame);
    motionButton.hidden = contextLost || reducedMotion.matches;
    if (motionButton.hidden) backdrop.dataset.scene = 'poster';
    if (paused || motionButton.hidden || document.hidden) return;
    last = performance.now();
    frame = requestAnimationFrame(animate);
  }

  motionButton.addEventListener('click', () => {
    paused = !paused;
    motionButton.textContent = paused ? '播放背景' : '暫停背景';
    updatePlayback();
  });
  document.addEventListener('visibilitychange', updatePlayback);
  reducedMotion.addEventListener('change', updatePlayback);
  riverCanvas.addEventListener('webglcontextlost', () => {
    contextLost = true;
    updatePlayback();
  });
  updatePlayback();
}
