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
  // Top of minimap = House (z = 17.6), bottom = Hack (z = 0)
  const toY = wz => pad + (1 - wz / SHEET.length) * innerH;
  const scale = innerW / SHEET.width;

  return {
    draw(match) {
      ctx.clearRect(0, 0, w, h);

      // Ice sheet card
      ctx.fillStyle = '#e7f4f7';
      ctx.beginPath();
      ctx.roundRect(pad - 3, pad - 3, innerW + 6, innerH + 6, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(24, 58, 54, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // House rings
      const hx = toX(SHEET.house.x);
      const hy = toY(SHEET.house.z);
      const rings = [
        [SHEET.house.outerRadius, '#7bc0d6'],
        [SHEET.house.midRadius, '#f6fbfd'],
        [SHEET.house.innerRadius, '#e27058'],
        [SHEET.house.buttonRadius, '#f7e4b9'],
      ];
      for (const [radius, fill] of rings) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(hx, hy, radius * scale, 0, Math.PI * 2);
        ctx.fill();
      }

      // Lines
      ctx.strokeStyle = 'rgba(24, 58, 54, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(toX(0), pad);
      ctx.lineTo(toX(0), h - pad);
      ctx.moveTo(pad, hy);
      ctx.lineTo(w - pad, hy);
      ctx.stroke();

      ctx.strokeStyle = '#c45139';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pad, toY(SHEET.launch.hogLine));
      ctx.lineTo(w - pad, toY(SHEET.launch.hogLine));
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

      const sr = Math.max(4.5, STONE.radius * scale);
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

      // Live score pill
      if (scoring.winner && scoring.points > 0) {
        const meta = PLAYERS[scoring.winner] ?? PLAYERS.P1;
        ctx.fillStyle = '#16332e';
        ctx.beginPath();
        ctx.roundRect(w * 0.5 - 30, 4, 60, 16, 8);
        ctx.fill();
        ctx.fillStyle = '#fff6df';
        ctx.font = '750 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${meta.label} +${scoring.points}`, w * 0.5, 12);
      }
    },
  };
}
