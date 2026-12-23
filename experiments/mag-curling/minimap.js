import {PLAYERS, SHEET, STONE} from './config.js';
import {computeEndScoring} from './rink.js';

export function createMinimap(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const pad = 10;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;

  const toX = wx => pad + ((wx + SHEET.halfWidth) / SHEET.width) * innerW;
  const toY = wz => pad + (1 - wz / SHEET.length) * innerH;
  const scaleX = innerW / SHEET.width;
  const scaleY = innerH / SHEET.length;
  const houseCenters = [SHEET.length - SHEET.house.z, SHEET.house.z];
  const rings = [
    [SHEET.house.outerRadius, '#7bc0d6'],
    [SHEET.house.midRadius, '#f6fbfd'],
    [SHEET.house.innerRadius, '#e27058'],
    [SHEET.house.buttonRadius, '#f7e4b9'],
  ];

  return {
    draw(match) {
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = '#e7f4f7';
      ctx.fillRect(pad - 3, pad - 3, innerW + 6, innerH + 6);

      // House rings
      const hx = toX(SHEET.house.x);
      for (const center of houseCenters) {
        for (const [radius, fill] of rings) {
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.ellipse(hx, toY(center), radius * scaleX, radius * scaleY, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Lines
      ctx.strokeStyle = 'rgba(24, 58, 54, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(toX(0), pad);
      ctx.lineTo(toX(0), h - pad);
      for (const center of houseCenters) {
        ctx.moveTo(pad, toY(center));
        ctx.lineTo(w - pad, toY(center));
      }
      ctx.stroke();

      ctx.strokeStyle = '#c45139';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const z of [SHEET.launch.hogLine, SHEET.houseHogLine]) {
        ctx.moveTo(pad, toY(z));
        ctx.lineTo(w - pad, toY(z));
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(28, 66, 62, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(pad, toY(SHEET.backLine));
      ctx.lineTo(w - pad, toY(SHEET.backLine));
      ctx.stroke();

      // Stones
      const scoring = computeEndScoring(match.stones);
      const scoringSet = new Set(scoring.scoringStoneIds);
      const list = [...match.stones];
      if (match.activeStone && (match.phase === 'dock' || match.phase === 'aiming')) {
        list.push(match.activeStone);
      }

      const sr = Math.max(4.5, STONE.radius * scaleX * 0.75);
      for (const stone of list) {
        if (!stone.active) continue;
        const sx = toX(stone.x);
        const sy = toY(stone.z);
        const meta = PLAYERS[stone.owner] ?? PLAYERS.P1;
        if (scoringSet.has(stone.uid)) {
          ctx.strokeStyle = '#ffd04d';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(sx, sy, sr + 2.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = meta.color;
        ctx.strokeStyle = '#1b2c2e';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    },
  };
}
