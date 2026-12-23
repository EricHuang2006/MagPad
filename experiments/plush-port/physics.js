import * as C from './vendor/cannon-es.js';

export const chute = {x:-2.26,z:1.36};
export const reach = {x:2.52,z:1.65};
export const step = 1/120;
export const duration = 5.1;
const smooth = t => {
  t = Math.min(1,Math.max(0,t));
  return t*t*(3-2*t);
};

export function createPhysics() {
  const world = new C.World({gravity:new C.Vec3(0,-12,0)});
  world.defaultContactMaterial.friction = .52;
  world.defaultContactMaterial.restitution = .035;
  world.solver.iterations = 16;
  function box(x,y,z,w,h,d) {
    const body = new C.Body({shape:new C.Box(new C.Vec3(w/2,h/2,d/2)),position:new C.Vec3(x,y,z)});
    world.addBody(body);
  }
  box(.94,-.2,0,4.52,.4,4.6);
  box(-2.26,-.2,-.94,1.88,.4,2.72);
  for (const sign of [-1,1]) {
    box(sign*3.3,2,0,.2,6,4.6);
    box(0,2,sign*2.4,6.4,6,.2);
  }
  box(-1.32,.52,1.36,.065,1.04,1.88);
  box(-2.26,.52,.42,1.88,1.04,.065);
  const toys = [];
  for (let layer=0;layer<2;layer++) {
    for (let row=0;row<(layer ? 3 : 4);row++) {
      for (let col=0;col<(layer ? 5 : 6);col++) {
        if (row>=2 && col<2) continue;
        if (layer && row===1 && col<2) continue;
        const x = (col-(layer ? 2 : 2.5))*1.064;
        const z = (row-(layer ? 1 : 1.5))*1.12;
        const body = new C.Body({mass:.35,linearDamping:.44,angularDamping:.81,
          position:new C.Vec3(x,.73+layer*1.35,z)});
        body.addShape(new C.Sphere(.475),new C.Vec3(0,.23,0));
        body.addShape(new C.Sphere(.375),new C.Vec3(0,-.23,0));
        for (const side of [-1,1]) body.addShape(new C.Sphere(.18),new C.Vec3(.21*side,-.42,.17));
        const tilt = layer ? .76 : .24;
        body.quaternion.setFromEuler((Math.random()-.5)*tilt-.15,Math.random()*.98-.49,(Math.random()-.5)*tilt);
        world.addBody(body);
        toys.push({type:(col+row*2+layer*3)%6,body});
      }
    }
  }
  const head = {x:0,y:4.31,z:0};
  // Probe the actual pile before descent. Each toy can tip or roll between turns.
  function pileHeight(aim) {
    let top = .78;
    const center = new C.Vec3();
    for (const {body,removed} of toys) {
      if (removed) continue;
      body.shapes.forEach((shape,i)=>{
        body.pointToWorldFrame(body.shapeOffsets[i],center);
        const d = Math.hypot(aim.x-center.x,aim.z-center.z);
        if (d <= shape.radius+.07) top = Math.max(top,center.y);
      });
    }
    return top;
  }
  let depth = 0;
  const fingers = Array.from({length:3},(_,i)=>{
    const angle = Math.PI*(i*2/3-.5);
    const body = new C.Body({type:C.Body.KINEMATIC,collisionFilterGroup:2,collisionFilterMask:1});
    body.quaternion.setFromEuler(0,-angle,0);
    for (let j=0;j<=8;j++) {
      const inset = Math.max(0,j-5)*.078;
      body.addShape(new C.Sphere(.084),new C.Vec3(-inset,-j*.127,0));
    }
    world.addBody(body);
    return {body,angle};
  });
  function tick(aim,time=0) {
    const carry = smooth((time-2.42)/1.25);
    const grip = smooth((time-.94)/.55)-smooth((time-3.74)/.42);
    const lower = smooth(time/.94)-smooth((time-1.54)/.88);
    head.x = aim.x+(chute.x-aim.x)*carry;
    head.z = aim.z+(chute.z-aim.z)*carry;
    if (!time) depth = 0;
    else if (!depth) depth = 4.31-Math.min(3.85,pileHeight(aim)+.84);
    head.y = 4.31-depth*lower;
    for (const {body,angle} of fingers) {
      const radius = .98-.405*grip;
      const goal = new C.Vec3(head.x+Math.cos(angle)*radius,head.y-.34,head.z+Math.sin(angle)*radius);
      goal.vsub(body.position,body.velocity);
      body.velocity.scale(1/step,body.velocity);
    }
    world.step(step);
    const prizes = [];
    for (const toy of toys) {
      if (!toy.removed && toy.body.position.y < -.65) {
        toy.removed = true;
        world.removeBody(toy.body);
        prizes.push(toy.type);
      }
    }
    return prizes;
  }
  for (const {body,angle} of fingers) body.position.set(Math.cos(angle)*.98,3.97,Math.sin(angle)*.98);
  for (let i=0;i<125;i++) tick({x:0,z:0});
  return {head,toys,fingers,tick,pileHeight};
}
