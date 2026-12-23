export const water = {left: 140, right: 830, top: 170, bottom: 450};

function polygon(ctx, color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fill();
}

function scenery(canvas) {
  const background = document.createElement('canvas');
  background.width = canvas.width;
  background.height = canvas.height;
  const ctx = background.getContext('2d');
  let seed = 71937;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const fill = (color, points) => polygon(ctx, color, points);

  ctx.fillStyle = '#c3d6bb';
  ctx.fillRect(0, 0, 960, 540);
  fill('#93ad9b', [[0,125],[115,40],[196,74],[284,29],[359,85],[435,63],[533,14],[599,65],[680,33],[772,83],[863,39],[960,96],[960,179],[0,179]]);
  fill('#aabfad', [[435,63],[533,14],[599,65],[540,55],[518,75]]);
  fill('#a8bdab', [[0,125],[115,40],[196,74],[138,62],[102,95]]);
  fill('#789980', [[0,131],[108,102],[216,123],[390,83],[499,109],[672,89],[799,114],[960,90],[960,200],[0,200]]);

  const shore = [[0,185],[115,167],[242,180],[378,148],[540,155],[686,140],[803,159],[960,143]];
  fill('#cbb789', [...shore,[960,540],[0,540]]);
  fill('#5b9b91', shore.map(([x,y]) => [x,y+11]).concat([[960,540],[0,540]]));
  fill('#438988', [[0,276],[224,218],[440,196],[645,218],[960,190],[960,540],[0,540]]);
  fill('#36757b', [[0,410],[190,339],[382,245],[610,263],[960,235],[960,540],[0,540]]);
  fill('#3a8184', [[144,540],[363,368],[618,304],[960,335],[960,540]]);

  for (let i = 0; i < 38; i++) {
    const x = i * 27 + random() * 18;
    const y = 154 + 13 * Math.sin(x / 140) + random() * 8;
    const h = 29 + random() * 48;
    ctx.fillStyle = '#655941';
    ctx.fillRect(x-2,y-13,4,13);
    for (let j = 0; j < 3; j++) {
      const base = y - 7 - j * h * .22;
      const width = h * (.34 - j * .045);
      const top = base - h * .56;
      fill('#476e59', [[x-width,base],[x,top],[x+width,base]]);
      fill('#668963', [[x-width,base],[x,top],[x+3,base-2]]);
    }
  }

  const splinter = ['#7db7a9','#8fc6b1','#4a9997','#2d6c74'];
  for (let i = 0; i < 216; i++) {
    const x = random()*960, y = 201+random()*339, length = 3+random()*29;
    ctx.globalAlpha = .24 + random() * .2;
    fill(splinter[i%splinter.length], [[x,y],[x+length,y-1],[x+length+4,y+1],[x+4,y+1.6]]);
  }
  ctx.globalAlpha = 1;

  for (const [x,y,s] of [[33,470,1.4],[81,497,1],[880,473,1],[930,451,1.2],[905,513,1.5]]) {
    fill('#6d8c66', [[x-20*s,y+10*s],[x-9*s,y-6*s],[x+8*s,y-9*s],[x+25*s,y+4*s],[x+10*s,y+14*s]]);
    fill('#a4ae80', [[x-20*s,y+10*s],[x-9*s,y-6*s],[x+8*s,y-9*s],[x-6*s,y+7*s]]);
    for (let i = 0; i < 5; i++) {
      const stem = x + (i-2)*6*s;
      fill(i%2 ? '#a4a367' : '#648c67', [[stem-2,y],[stem+(i-2)*4,y-(22+random()*22)*s],[stem+3,y]]);
    }
  }

  fill('#554f43', [[0,481],[189,479],[208,521],[0,540]]);
  fill('#987653', [[0,468],[188,465],[202,505],[0,525]]);
  for (let i=0; i<8; i++) {
    const x=i*24;
    fill(i%2 ? '#a7845d' : '#b49167', [[x,467],[x+22,467],[x+35,521-x*.09],[x+12,523-x*.09]]);
  }
  for (const [x,y] of [[44,469],[169,465],[190,499]]) {
    ctx.fillStyle = '#695339';
    ctx.fillRect(x-4,y-10,8,20);
    ctx.fillStyle = '#c09a6a';
    ctx.fillRect(x-4,y-11,8,4);
  }
  return background;
}

function ring(ctx, x, y, radius, alpha) {
  ctx.strokeStyle = `rgba(212,241,218,${alpha})`;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(x,y,radius,radius*.58,0,0,Math.PI*2);
  ctx.stroke();
}

function fishShape(ctx, fish, caught = false) {
  ctx.save();
  ctx.translate(fish.x,fish.y);
  ctx.scale(fish.facing * fish.size,fish.size);
  const shade = caught ? '#dfad64' : '#184e56';
  const edge = caught ? '#f3d396' : '#2d6970';
  polygon(ctx,shade,[[-18,0],[-9,-6],[7,-7],[16,0],[7,7],[-9,5],[-18,0],[-24,-7],[-24,6]]);
  polygon(ctx,edge,[[-13,0],[-7,-6],[7,-7],[15,-1],[3,1]]);
  if (caught) {
    ctx.fillStyle = '#273d37';
    ctx.fillRect(8,-2,2,2);
  }
  ctx.restore();
}

export function createPond(canvas) {
  const ctx = canvas.getContext('2d');
  const background = scenery(canvas);
  return ({fish, float, time, bite, catchEffect}) => {
    ctx.drawImage(background,0,0);
    for (const fishView of fish) fishShape(ctx,fishView);
    const {x,y} = float;
    const tug = bite ? 3*Math.sin(time*42) : Math.sin(time*3)*1.6;
    const wave = (time * (bite ? 3 : .7)) % 1;
    ring(ctx,x,y,10+wave*(bite ? 29 : 13),(1-wave)*.6);
    if (bite) ring(ctx,x,y,22+wave*25,(1-wave)*.6);
    ctx.strokeStyle = '#f3e1aeaa';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(167,479);
    ctx.quadraticCurveTo(x*.53+70,y+45,x,y+tug);
    ctx.stroke();
    ctx.fillStyle = '#1b4c4b';
    ctx.beginPath(); ctx.ellipse(x+1,y+2,10,5,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle = '#efe6c6';
    ctx.beginPath(); ctx.ellipse(x,y+tug,6,bite ? 4 : 8,-.1,0,Math.PI*2); ctx.fill();
    ctx.fillStyle = '#e4865a';
    ctx.beginPath(); ctx.ellipse(x,y+tug-4,6,bite ? 2 : 4,-.1,0,Math.PI*2); ctx.fill();
    if (catchEffect) {
      const age = time-catchEffect.at;
      if (age < .72) {
        ring(ctx,catchEffect.x,catchEffect.y,16+age*54,(1-age/.72)*.8);
        const jump = Math.sin(Math.PI * age/.72) * 47;
        fishShape(ctx,{x:catchEffect.x+age*28,y:catchEffect.y-jump,facing:1,size:1.3},true);
      }
    }
  };
}
