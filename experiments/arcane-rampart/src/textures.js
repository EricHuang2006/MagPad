import * as T from '../../river-run/vendor/three/three.module.min.js';

// Every surface in the game is painted here at load time, so the game ships no image files.
const TAU = Math.PI * 2;

export function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Smooth value noise for terrain and for deciding where forests grow.
export function createNoise(seed) {
  const corner = (ix, iy) => {
    let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + seed | 0;
    h = Math.imul(h ^ h >>> 13, 1274126177);
    return ((h ^ h >>> 16) >>> 0) / 4294967296;
  };
  function noise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const top = corner(ix, iy) + (corner(ix + 1, iy) - corner(ix, iy)) * sx;
    const bottom = corner(ix, iy + 1) + (corner(ix + 1, iy + 1) - corner(ix, iy + 1)) * sx;
    return top + (bottom - top) * sy;
  }
  function fbm(x, y, octaves = 5) {
    let total = 0, weight = 0.5, scale = 1, sum = 0;
    for (let i = 0; i < octaves; i++) {
      total += noise(x * scale + i * 17.1, y * scale - i * 9.3) * weight;
      sum += weight;
      weight *= 0.5;
      scale *= 2.03;
    }
    return total / sum;
  }
  // Sharp crests, for mountain ridgelines.
  function ridged(x, y, octaves = 5) {
    let total = 0, weight = 0.5, scale = 1, sum = 0;
    for (let i = 0; i < octaves; i++) {
      const crest = 1 - Math.abs(noise(x * scale + i * 31.7, y * scale + i * 11.9) * 2 - 1);
      total += crest * crest * weight;
      sum += weight;
      weight *= 0.5;
      scale *= 2.1;
    }
    return total / sum;
  }
  return {noise, fbm, ridged};
}

export function canvasOf(width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// Layers of blurred random cells: soft grey noise for grit and weathering.
export function noiseCanvas(size, random, layers = [[4, 1], [8, 0.5], [16, 0.45], [32, 0.4], [64, 0.3], [128, 0.25]]) {
  const canvas = canvasOf(size);
  const context = canvas.getContext('2d');
  for (const [cells, weight] of layers) {
    const layer = canvasOf(cells);
    const layerContext = layer.getContext('2d');
    const pixels = layerContext.createImageData(cells, cells);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = random() * 255;
      pixels.data[i + 3] = 255;
    }
    layerContext.putImageData(pixels, 0, 0);
    context.globalAlpha = weight;
    context.drawImage(layer, 0, 0, size, size);
  }
  context.globalAlpha = 1;
  return canvas;
}

export function tiled(canvas, repeatX = 1, repeatY = 1, colour = true) {
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  if (colour) texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function glowTexture() {
  const canvas = canvasOf(64);
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, '#ffffff');
  gradient.addColorStop(0.25, '#ffffffb0');
  gradient.addColorStop(1, '#ffffff00');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(canvas);
}

// A soft dark blot, used for smoke puffs and for scorch marks on the ground.
export function blotTexture(random) {
  const canvas = canvasOf(128);
  const context = canvas.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 64 + (random() - 0.5) * 56, y = 64 + (random() - 0.5) * 56, radius = 14 + random() * 26;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,0.3)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

// Weathering for stonework: broad blotches in red, streaks that run down a wall in green.
export function grimeTexture(random) {
  const size = 256;
  const blotches = noiseCanvas(size, random, [[4, 1], [8, 0.6], [16, 0.5], [32, 0.35]]).getContext('2d').getImageData(0, 0, size, size).data;
  const narrow = noiseCanvas(size, random, [[32, 1], [64, 0.6], [128, 0.4]]);
  const streaked = canvasOf(size);
  const streakContext = streaked.getContext('2d');
  streakContext.drawImage(narrow, 0, 0, size, 10, 0, 0, size, size);
  const streaks = streakContext.getImageData(0, 0, size, size).data;
  const canvas = canvasOf(size);
  const context = canvas.getContext('2d');
  const pixels = context.createImageData(size, size);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = blotches[i];
    pixels.data[i + 1] = streaks[i];
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  return tiled(canvas, 1, 1, false);
}

export function standardCanvas(random) {
  // The cloth of a war standard, hoist on the left and fly on the right: a blue field edged in
  // gold, a tower on a lozenge, a swallowtail cut, and the wear of a long campaign.
  const canvas = canvasOf(512, 320);
  const c = canvas.getContext('2d');
  const field = c.createLinearGradient(0, 0, 0, 320);
  field.addColorStop(0, '#1d3f86');
  field.addColorStop(0.5, '#17346f');
  field.addColorStop(1, '#10264f');
  c.fillStyle = field;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(512, 0);
  c.lineTo(408, 160);
  c.lineTo(512, 320);
  c.lineTo(0, 320);
  c.fill();
  c.globalCompositeOperation = 'source-atop';
  // A darker band down the hoist where the cloth is sewn round the rope.
  c.fillStyle = '#0c1c3c';
  c.fillRect(0, 0, 16, 320);
  c.strokeStyle = '#d8b25a';
  c.lineWidth = 9;
  for (const y of [20, 300]) {
    c.beginPath();
    c.moveTo(16, y);
    c.lineTo(500, y);
    c.stroke();
  }
  c.lineWidth = 3;
  for (const y of [34, 286]) {
    c.beginPath();
    c.moveTo(16, y);
    c.lineTo(500, y);
    c.stroke();
  }
  // The device: a gold lozenge bearing a tower.
  c.fillStyle = '#e2bf66';
  c.beginPath();
  c.moveTo(205, 56);
  c.lineTo(290, 160);
  c.lineTo(205, 264);
  c.lineTo(120, 160);
  c.fill();
  c.fillStyle = '#17346f';
  c.beginPath();
  c.moveTo(205, 78);
  c.lineTo(272, 160);
  c.lineTo(205, 242);
  c.lineTo(138, 160);
  c.fill();
  c.fillStyle = '#f0d27c';
  c.fillRect(186, 138, 38, 62);
  for (const x of [182, 199, 216]) c.fillRect(x, 124, 12, 16);
  c.fillStyle = '#17346f';
  c.beginPath();
  c.arc(205, 200, 9, Math.PI, 0);
  c.fillRect(196, 186, 18, 14);
  c.fill();
  for (const x of [72, 338]) {
    c.fillStyle = '#e2bf66';
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const turn = i * Math.PI / 5 - Math.PI / 2, reach = i % 2 ? 7 : 17;
      c.lineTo(x + Math.cos(turn) * reach, 160 + Math.sin(turn) * reach);
    }
    c.fill();
  }
  // Weave: fine threads both ways, then sun-fade, stains and soot.
  c.globalAlpha = 0.07;
  c.fillStyle = '#000';
  for (let y = 0; y < 320; y += 2) c.fillRect(0, y, 512, 1);
  c.fillStyle = '#fff';
  for (let x = 0; x < 512; x += 3) c.fillRect(x, 0, 1, 320);
  c.globalAlpha = 1;
  for (let i = 0; i < 46; i++) {
    const x = random() * 512, y = random() * 320, radius = 14 + random() * 46;
    const stain = c.createRadialGradient(x, y, 0, x, y, radius);
    stain.addColorStop(0, random() < 0.6 ? 'rgba(10,8,6,0.3)' : 'rgba(210,200,170,0.16)');
    stain.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = stain;
    c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  const soot = c.createLinearGradient(300, 0, 512, 0);
  soot.addColorStop(0, 'rgba(8,6,5,0)');
  soot.addColorStop(1, 'rgba(8,6,5,0.5)');
  c.fillStyle = soot;
  c.fillRect(300, 0, 212, 320);
  // The fly is frayed: nicks and tears eaten out of the swallowtail and the lower edge.
  c.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 34; i++) {
    const along = random(), upper = random() < 0.5;
    const x = 512 - along * 104, y = upper ? along * 160 : 320 - along * 160;
    c.beginPath();
    c.ellipse(x + (random() - 0.3) * 10, y + (upper ? 1 : -1) * random() * 6, 3 + random() * 12, 1.5 + random() * 4, upper ? 0.99 : -0.99, 0, Math.PI * 2);
    c.fill();
  }
  for (let i = 0; i < 9; i++) {
    c.beginPath();
    c.ellipse(330 + random() * 180, 318, 4 + random() * 10, 2 + random() * 6, 0, 0, Math.PI * 2);
    c.fill();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// Cut-out pictures keep the colour of their edges in the fully transparent pixels around them,
// which stops a dark fringe appearing around every tree at a distance.
export function cutout(canvas, [red, green, blue]) {
  const {width, height} = canvas;
  const source = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4, to = ((height - 1 - y) * width + x) * 4;
      const alpha = source[from + 3];
      const keep = alpha > 10;
      data[to] = keep ? source[from] : red;
      data[to + 1] = keep ? source[from + 1] : green;
      data[to + 2] = keep ? source[from + 2] : blue;
      data[to + 3] = alpha;
    }
  }
  const texture = new T.DataTexture(data, width, height, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// One of the host waiting beyond the field: a helmed figure with shield and spear.
export function paintSoldier(random) {
  const width = 64, height = 128;
  const canvas = canvasOf(width, height);
  const context = canvas.getContext('2d');
  const skin = 'hsl(' + (80 + random() * 30) + ',22%,' + (20 + random() * 8) + '%)';
  context.strokeStyle = '#2a211a';
  context.lineWidth = 2.5;
  context.beginPath();
  context.moveTo(49, 4);
  context.lineTo(49, 124);
  context.stroke();
  context.fillStyle = '#9aa0a8';
  context.beginPath();
  context.moveTo(49, 0);
  context.lineTo(53, 13);
  context.lineTo(45, 13);
  context.fill();
  context.fillStyle = '#191715';
  context.fillRect(21, 84, 9, 42);
  context.fillRect(33, 84, 9, 42);
  context.fillStyle = '#2f2f36';
  context.fillRect(17, 44, 29, 46);
  context.fillStyle = skin;
  context.fillRect(23, 26, 17, 18);
  context.fillStyle = '#3d3d45';
  context.beginPath();
  context.arc(31.5, 27, 11, Math.PI, 0);
  context.fill();
  context.fillRect(30, 20, 3, 16);
  context.fillStyle = '#5a1a14';
  context.beginPath();
  context.ellipse(18, 66, 13, 17, 0, 0, TAU);
  context.fill();
  context.fillStyle = '#8a8f98';
  context.beginPath();
  context.arc(18, 66, 4, 0, TAU);
  context.fill();
  return canvas;
}
