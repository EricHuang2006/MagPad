import * as T from 'three';
import {GLTFLoader} from '../river-run/vendor/three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from '../river-run/vendor/three/addons/utils/BufferGeometryUtils.js';


const up = new T.Vector3(0,1,0);
function span(part,a,b) {
  part.position.lerpVectors(a,b,.5);
  const direction = new T.Vector3().subVectors(b,a);
  part.scale.y = direction.length();
  part.quaternion.setFromUnitVectors(up,direction.normalize());
}

// The physics origin sits 0.605 units above the soles. Bake the static
// fabric colors into one shared geometry per character for all copies of each toy.
async function loadAnimal(loader, name) {
  const {scene} = await loader.loadAsync(new URL('./models/' + name + '.glb', import.meta.url).href);
  scene.updateMatrixWorld(true);
  const parts = [];
  scene.traverse(node => {
    if (!node.isMesh) return;
    const geo = node.geometry;
    geo.applyMatrix4(node.matrixWorld);
    for (const key of Object.keys(geo.attributes)) {
      if (key !== 'position' && key !== 'normal') geo.deleteAttribute(key);
    }
    const colors = new T.BufferAttribute(new Float32Array(geo.attributes.position.count*3),3);
    for (let i=0; i<colors.count; i++) {
      node.material.color.toArray(colors.array,i*3);
    }
    geo.setAttribute('color',colors);
    parts.push(geo.index ? geo.toNonIndexed() : geo);
  });
  const geometry = mergeGeometries(parts);
  geometry.scale(.47,.47,.47);
  geometry.translate(0,-.605,0);
  const fabric = new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.92});
  // Anchor the fine nap to the model so it follows the toy through a tumble.
  fabric.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 clothPoint;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nclothPoint = position;'
    );
    shader.fragmentShader = 'varying vec3 clothPoint;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
      vec3 cell = fract(floor(clothPoint * vec3(136., 174., 131.)) * .1031);
      cell += dot(cell, cell.yzx + 33.33);
      float grain = fract((cell.x + cell.y) * cell.z);
      float cloth = smoothstep(.05, .24, length(diffuseColor.rgb));
      diffuseColor.rgb *= mix(1., .76 + .34 * grain, cloth);`
    );
  };
  return new T.Mesh(geometry,fabric);
}

export async function createMachine(canvas) {
  const loader = new GLTFLoader();
  const characters = ['bear','bunny','frog','cat','penguin','pig'];
  const models = await Promise.all(characters.map(name => loadAnimal(loader,name)));
  const renderer = new T.WebGLRenderer({canvas,antialias:true});
  renderer.setSize(1440,840,false);
  const scene = new T.Scene();
  scene.background = new T.Color(0x123b42);
  const camera = new T.PerspectiveCamera(32,12/7,.1,70);
  const {scene:cabinet} = await loader.loadAsync(new URL('./models/cabinet.glb',import.meta.url).href);
  scene.add(cabinet);
  const part = name => cabinet.getObjectByName(name);
  const contact = document.createElement('canvas');
  contact.width = contact.height = 128;
  const paint = contact.getContext('2d');
  const shade = paint.createRadialGradient(64,64,25,64,64,64);
  shade.addColorStop(0,'rgba(0,0,0,.45)');
  shade.addColorStop(1,'rgba(0,0,0,0)');
  paint.fillStyle = shade;
  paint.fillRect(0,0,128,128);
  const shadow = new T.Mesh(new T.PlaneGeometry(12,9),new T.MeshBasicMaterial({
    map:new T.CanvasTexture(contact),transparent:true,depthWrite:false
  }));
  shadow.rotation.x = -Math.PI/2;
  shadow.position.y = -2.22;
  scene.add(shadow);
  const head = part('Motor');
  const carriage = part('Carriage');
  const rail = part('Gantry');
  // The carriage belongs to the rail, not the rotating motor in the GLB.
  rail.add(carriage);
  const roof = part('Canopy');
  const cable = part('Cord');
  const claws = Array.from({length:3},(_,i)=>({
    arm:part('Arm'+i),shaft:part('Shank'+i),tip:part('Tip'+i)
  }));
  cabinet.traverse(node=>{
    if (!node.isMesh) return;
    if (node.material.transparent) node.material.depthWrite=false;
    if (node.material.name === 'Glass') {
      node.material.opacity = .065;
      node.material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec2 view = vViewPosition.xy / vViewPosition.z;
          float streak = abs(view.x + .31*view.y - .186);
          float sheen = .11*(1.-smoothstep(.012,.029,streak))
                      + .07*(1.-smoothstep(.002,.006,abs(streak-.038)));
          diffuseColor.a += sheen;
          outgoingLight += vec3(sheen*3.);
          #include <opaque_fragment>
        `);
      };
    }
    node.receiveShadow = !node.material.transparent;
  });
  // Softbox reflections for the brushed metal and glass.
  const room = new T.Scene();
  room.background = new T.Color(0x657880);
  for (const x of [-4,4]) {
    const panel = new T.Mesh(new T.PlaneGeometry(2,8),new T.MeshBasicMaterial({color:new T.Color(3,3,3)}));
    panel.position.set(x,2,3);
    panel.lookAt(0,0,0);
    room.add(panel);
  }
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room).texture;
  pmrem.dispose();
  scene.add(new T.HemisphereLight(0xfff8eb,0xffdcc1,1.14));
  const sun = new T.DirectionalLight(0xfff3dc,1.8);
  sun.position.set(-3,10,4);
  scene.add(sun);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:1,far:22});
  sun.shadow.mapSize.set(1024,1024);
  sun.shadow.normalBias=.022;
  const fill = new T.PointLight(0xffe5be,13,9);
  fill.position.set(0,4.4,1);
  scene.add(fill);
  const guide = new T.Mesh(new T.RingGeometry(.32,.355,48),new T.MeshBasicMaterial({color:0xffffb5,depthTest:false,transparent:true,opacity:.91}));
  guide.rotation.x=-Math.PI/2;
  guide.renderOrder=5;
  scene.add(guide);
  const pieces = [];
  function draw(game,aim,locked,grab,mode) {
    const time = grab?.time ?? 0;
    const focus = Math.sin(Math.PI*Math.min(1,time/4.85))**2;
    const showCabinet = mode==='ready' || mode==='done';
    roof.visible = showCabinet;
    guide.visible = !grab && !showCabinet;
    if (showCabinet) {
      camera.position.set(4.5,4.55,18.2);
      camera.lookAt(0,1.63,0);
      camera.zoom=1;
    } else {
      const pan = game.head.x*.55*focus;
      camera.position.set(pan+2*focus,8.9-4.6*focus,11.4);
      camera.lookAt(pan,1.98+.43*focus,0);
      camera.zoom=1.15+.33*focus;
    }
    camera.updateProjectionMatrix();
    game.toys.forEach(({body,type,removed,squash},i)=>{
      if (!pieces[i]) {
        const model = models[type].clone();
        model.castShadow = model.receiveShadow = true;
        scene.add(model);
        pieces.push(model);
      }
      const model = pieces[i];
      model.visible = !removed;
      model.position.copy(body.position);
      model.quaternion.copy(body.quaternion);
      // Stuffing bulges slightly across the unloaded axes.
      const {x,y,z} = squash;
      model.scale.set(1-x+.22*(y+z),1-y+.22*(x+z),1-z+.22*(x+y));
    });
    head.position.copy(game.head);
    head.quaternion.copy(game.motor.quaternion);
    rail.position.z=game.trolley.z;
    carriage.position.set(game.trolley.x,0,0);
    const eyelet = new T.Vector3().copy(game.motor.pointToWorldFrame(game.eyelet));
    span(cable,eyelet,new T.Vector3().copy(game.trolley));
    game.fingers.forEach(({body},i)=>{
      const claw = claws[i];
      const top = new T.Vector3().copy(body.position);
      const bend = new T.Vector3().copy(body.pointToWorldFrame(body.shapeOffsets[5]));
      const end = new T.Vector3().copy(body.pointToWorldFrame(body.shapeOffsets[8]));
      span(claw.arm,head.position,top);
      span(claw.shaft,top,bend);
      span(claw.tip,bend,end);

    });

    guide.position.set(aim.x,game.pileHeight(aim),aim.z);
    guide.material.color.set(locked?0xff6b35:0xfffee0);
    renderer.render(scene,camera);
  }
  function point(game,x,y) {
    const ray = new T.Raycaster();
    ray.setFromCamera({x:x*2-1,y:1-y*2},camera);
    // Intersect the same compound bodies as the claw, skipping decorative fibres.
    const sphere = new T.Sphere();
    const hit = new T.Vector3();
    let closest = Infinity;
    let height = .78;
    for (const {body,removed} of game.toys) {
      if (removed) continue;
      body.shapes.forEach((shape,index)=>{
        sphere.center.copy(body.pointToWorldFrame(body.shapeOffsets[index]));
        sphere.radius = shape.radius;
        if (!ray.ray.intersectSphere(sphere,hit)) return;
        const distance = ray.ray.origin.distanceToSquared(hit);
        if (distance < closest) {
          closest = distance;
          height = sphere.center.y;
        }
      });
    }
    return ray.ray.intersectPlane(new T.Plane(up,-height),new T.Vector3());
  }
  return {draw,point};
}
