import * as C from './vendor/cannon-es.js';

const open = .98, closed = .575;
const motorGroup = 2;
const eyelet = new C.Vec3(0,.30,0);
const woundLength = 4.89-4.31-eyelet.y;
const clearance = .12; // Includes the knuckle and a small gap to the glass.
export const reach = {x:3.2-open*Math.sqrt(.75)-clearance,back:2.3-open-clearance,front:2.3-open/2-clearance};
export const chute = {x:-reach.x,z:1.36};
const lips = [
  {x:-1.32,z:1.36,w:.10,d:1.91},
  {x:-2.26,z:.42,w:1.91,d:.10}
];
const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
export const step = 1/120;
export const duration = 5.1;
const smooth = t => {
  t = Math.min(1,Math.max(0,t));
  return t*t*(3-2*t);
};

// The winch can pull on the eyelet, but cannot push the motor through
// something when a finger catches and the line goes slack.
class Suspension extends C.DistanceConstraint {
  constructor(anchor,motor) {
    super(anchor,motor,woundLength);
    this.distanceEquation.maxForce = 0;
  }
  update() {
    const {ni,ri,rj} = this.distanceEquation;
    this.bodyB.quaternion.vmult(eyelet,rj);
    this.bodyB.position.vsub(this.bodyA.position,ni);
    ni.vadd(rj,ni);
    ni.normalize();
    ni.scale(this.distance,ri);
  }
}

export function createPhysics() {
  const world = new C.World({gravity:new C.Vec3(0,-12,0)});
  // Tight bounds avoid testing every finger bead against the whole pile.
  world.broadphase.useBoundingBoxes = true;
  // Let compressed stuffing recover over several steps instead of kicking
  // the toy back out of a contact. Keep the metal joints and stops firm.
  const plushContact = {restitution:0,contactEquationRelaxation:10,contactEquationStiffness:4200};
  Object.assign(world.defaultContactMaterial,plushContact,{friction:.52});
  const metal = new C.Material(), housing = new C.Material();
  const fabric = new C.Material(), pad = new C.Material();
  const gripContact = new C.ContactMaterial(pad,fabric,{...plushContact,contactEquationStiffness:1400});
  world.addContactMaterial(gripContact);
  const hardContact = {friction:.16,restitution:.015,contactEquationStiffness:1e6};
  world.addContactMaterial(new C.ContactMaterial(metal,metal,hardContact));
  world.addContactMaterial(new C.ContactMaterial(housing,metal,hardContact));
  // Only the finger pads should carry fabric. Keep normal contact on the
  // motor, but don't let tangential friction lift a toy brushing its side.
  world.addContactMaterial(new C.ContactMaterial(housing,fabric,{...plushContact,friction:0}));
  world.solver.iterations = 16;
  function box(x,y,z,w,h,d) {
    const body = new C.Body({material:metal,shape:new C.Box(new C.Vec3(w/2,h/2,d/2)),position:new C.Vec3(x,y,z)});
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
  for (const lip of lips) box(lip.x,1.04,lip.z,lip.w,.06,lip.d);
  const toys = [];
  for (let layer=0;layer<2;layer++) {
    for (let row=0;row<(layer ? 3 : 4);row++) {
      for (let col=0;col<(layer ? 5 : 6);col++) {
        if (row>=2 && col<2) continue;
        if (layer && row===1 && col<2) continue;
        const x = (col-(layer ? 2 : 2.5))*1.064;
        const z = (row-(layer ? 1 : 1.5))*1.12;
        const type = (col+row*2+layer*3)%6;
        const body = new C.Body({material:fabric,mass:.35,linearDamping:.55,angularDamping:.92,
          position:new C.Vec3(x,.73+layer*1.35,z)});
        body.addShape(new C.Sphere(.475),new C.Vec3(0,.23,0));
        body.addShape(new C.Sphere(.375),new C.Vec3(0,-.23,0));
        for (const side of [-1,1]) body.addShape(new C.Sphere(.18),new C.Vec3(.21*side,-.42,.17));
        // The ears can fold between toys, but shouldn't poke through the
        // red housing. Only the motor's shapes have this collision group.
        for (const side of [-1,1]) {
          if (type===2 || type===4) continue;
          const ear = new C.Sphere(.155);
          ear.collisionFilterMask = motorGroup;
          const offset = type===1 ? new C.Vec3(.23*side,.87,.02) : new C.Vec3(.34*side,.54,.04);
          body.addShape(ear,offset);
        }
        const tilt = layer ? .76 : .24;
        body.quaternion.setFromEuler((Math.random()-.5)*tilt-.15,Math.random()*.98-.49,(Math.random()-.5)*tilt);
        world.addBody(body);
        toys.push({type,body,pressure:new C.Vec3(),squash:new C.Vec3()});
      }
    }
  }
  const byBody = new Map(toys.map(toy=>[toy.body,toy]));
  const normal = new C.Vec3();
  function press(body,contact) {
    const toy = byBody.get(body);
    if (!toy) return;
    body.vectorToLocalFrame(contact.ni,normal);
    const load = Math.max(0,contact.multiplier);
    for (const axis of ['x','y','z']) toy.pressure[axis] += load*normal[axis]**2;
  }
  function updateStuffing() {
    for (const toy of toys) toy.pressure.setZero();
    for (const contact of world.contacts) {
      press(contact.bi,contact);
      press(contact.bj,contact);
    }
    for (const {pressure,squash} of toys) {
      for (const axis of ['x','y','z']) {
        const target = .06*pressure[axis]/(pressure[axis]+18);
        squash[axis] += (target-squash[axis])*(target>squash[axis] ? .18 : .035);
      }
    }
  }
  const anchor = new C.Body({type:C.Body.KINEMATIC,position:new C.Vec3(0,4.89,0)});
  anchor.material = metal;
  anchor.collisionFilterMask = 2;
  anchor.addShape(new C.Box(new C.Vec3(.32,.085,.23)));
  const trolley = anchor.position;
  world.addBody(anchor);
  const hardware = {material:metal,collisionFilterGroup:2,collisionFilterMask:1,
    linearDamping:0,angularDamping:.85};
  const motor = new C.Body({...hardware,material:housing,mass:3.2,position:new C.Vec3(0,4.31,0)});
  const head = motor.position;
  // Match the red housing, lower flange and central boss in cabinet.glb.
  motor.addShape(new C.Cylinder(.35,.35,.45,16));
  // Bevel the step under the housing so soft ears slide off the boss.
  motor.addShape(new C.Cylinder(.35,.18,.085,16),new C.Vec3(0,-.2675,0));
  motor.addShape(new C.Cylinder(.24,.24,.06,12),new C.Vec3(0,.225,0));
  motor.addShape(new C.Sphere(.10),new C.Vec3(0,.24,0));
  for (const shape of motor.shapes) shape.collisionFilterGroup = motorGroup;
  world.addBody(motor);
  const cable = new Suspension(anchor,motor);
  world.addConstraint(cable);
  function travel(axis,target,min,max) {
    const delta = clamp(target,min,max)-trolley[axis];
    const velocity = clamp(delta/step,-7,7);
    // Assist the short arcade-scale traverse. The remaining acceleration
    // excites the pendulum, which is free to swing past the stopped trolley.
    for (const body of assembly) {
      body.velocity[axis] += .83*(velocity-anchor.velocity[axis]);
      body.force[axis] += body.mass*2.4*(velocity-body.velocity[axis]);
    }
    anchor.velocity[axis] = velocity;
  }
  // Probe the actual pile before descent. Each toy can tip or roll between turns.
  function pileHeight(aim) {
    let top = .78;
    const center = new C.Vec3();
    for (const {body,removed} of toys) {
      if (removed) continue;
      body.shapes.forEach((shape,i)=>{
        if (shape.collisionFilterMask===motorGroup) return;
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
    const body = new C.Body({...hardware,mass:.34,
      position:new C.Vec3(Math.cos(angle)*open,3.97,Math.sin(angle)*open)});
    body.quaternion.setFromEuler(0,-angle,0);
    for (let j=0;j<=8;j++) {
      const inset = Math.max(0,j-5)*.078;
      const bead = new C.Sphere(.10);
      bead.material = pad;
      body.addShape(bead,new C.Vec3(-inset,-j*.127,0));
    }
    world.addBody(body);
    // A sliding joint drives the grip while transmitting impacts and torque
    // from each finger back to the suspended motor.
    const joint = new C.LockConstraint(motor,body);
    joint.pivotB.setZero();
    world.addConstraint(joint);
    return {body,angle,joint};
  });
  const assembly = [motor,...fingers.map(finger=>finger.body)];
  function tick(aim,time=0) {
    const carry = smooth((time-2.42)/1.25);
    const grip = smooth((time-.94)/.55)-smooth((time-3.74)/.42);
    const lower = smooth(time/.94)-smooth((time-1.54)/.88);
    travel('x',aim.x+(chute.x-aim.x)*carry,-reach.x,reach.x);
    travel('z',aim.z+(chute.z-aim.z)*carry,-reach.back,reach.front);
    if (!lower) depth = 0;
    else if (!depth) depth = 4.31-Math.min(3.85,pileHeight(aim)+.84);
    cable.distance = woundLength+depth*lower;
    // Resist twisting the bundle of wires. A light centering torque damps
    // the motor independently of the pendulum's lateral motion.
    const q = motor.quaternion, spin = motor.angularVelocity;
    const sign = q.w < 0 ? -1 : 1;
    const stiffness = sign*(90+1800*(q.x*q.x+q.z*q.z));
    motor.torque.set(-stiffness*q.x-8*spin.x,-12*q.y*sign-3*spin.y,-stiffness*q.z-8*spin.z);
    if (motor.velocity.y>0 && head.y>3.65) {
      const brake = Math.max(0,motor.velocity.y-4*(4.31-head.y));
      for (const body of assembly) body.force.y -= body.mass*20*brake;
    }
    const radius = open+(closed-open)*grip;
    // Smooth outside surfaces slip into gaps before the grip pads engage.
    gripContact.friction = .003+.50*smooth((grip-.45)/.4);
    for (const {angle,joint} of fingers) {
      joint.pivotA.set(Math.cos(angle)*radius,-.34,Math.sin(angle)*radius);
    }
    world.step(step);
    updateStuffing();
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
  for (let i=0;i<125;i++) tick({x:0,z:0});
  return {head,motor,eyelet,trolley,toys,fingers,tick,pileHeight};
}
