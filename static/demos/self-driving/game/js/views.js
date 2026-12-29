// Cameras and rendering: the dashcam that Python sees, the view for the human,
// and the ground-truth mask.

import * as THREE from "three";
import { CameraSensor } from "./sensor.js";
import { VEHICLE } from "./vehicle.js";

export const DASHCAM = { width: 640, height: 480, hfovDeg: 65, heightM: 1.22 };

// Class ids of perception/types.py (SEG_*), the comma10k order.
const CLASS_ID = { road: 0, lane: 1, undrivable: 2, movable: 3 };

const FAR = 420; // just behind the sky dome

const verticalFov = (hfovDeg, aspect) =>
  (2 * Math.atan(Math.tan((hfovDeg * Math.PI) / 360) / aspect) * 180) / Math.PI;

export class Views {
  constructor(canvas) {
    // The dashcam picture is drawn in a corner of this canvas and copied out
    // before the human view is drawn over it: one renderer, one set of textures.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.68;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.canvas = canvas;
    const { width, height, hfovDeg } = DASHCAM;
    this.dashcam = new THREE.PerspectiveCamera(verticalFov(hfovDeg, width / height), width / height, 0.3, FAR);
    this.human = new THREE.PerspectiveCamera(50, 1, 0.3, FAR);
    this.chase = false;
    this.sensor = new CameraSensor(width, height);
    this.smoothTheta = null;
    this.resize(width, height);
  }

  resize(width, height) {
    this.width = Math.max(width, DASHCAM.width);
    this.height = Math.max(height, DASHCAM.height);
    this.renderer.setSize(this.width, this.height, false);
    this.human.aspect = this.width / this.height;
  }

  /** Reflections for car paint and glass: a blurred copy of the sky. */
  setEnvironment(world, extras = []) {
    const generator = new THREE.PMREMGenerator(this.renderer);
    const scene = new THREE.Scene();
    const dome = world.sky.clone();
    dome.position.set(0, -2, 0);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(390, 32), new THREE.MeshBasicMaterial({ color: 0x3f3f3c }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2;
    scene.add(dome, floor);
    const environment = generator.fromScene(scene, 0, 0.1, 1000).texture;
    // Only shiny things get it. Set on the whole scene, it would also slow
    // down every pixel of grass.
    for (const { object } of [...world.traffic.actors, ...extras]) {
      object.traverse((m) => { if (m.isMesh) m.material.envMap = environment; });
    }
    generator.dispose();
  }

  #poseDashcam(world) {
    const v = world.vehicle;
    const p = v.pointAhead(VEHICLE.cameraAhead);
    this.dashcam.position.set(p.x, DASHCAM.heightM, -p.y);
    // A three.js camera looks along its -Z axis; turn that onto the car's heading.
    this.dashcam.rotation.set(0, v.theta - Math.PI / 2, 0);
    this.dashcam.updateMatrixWorld();
  }

  #drawDashcam(world) {
    const { width, height } = DASHCAM;
    this.#poseDashcam(world);
    world.aim(this.dashcam);
    this.renderer.setViewport(0, this.height - height, width, height);
    this.renderer.setScissor(0, this.height - height, width, height);
    this.renderer.setScissorTest(true);
    this.renderer.render(world.scene, this.dashcam);
    this.renderer.setScissorTest(false);
    this.sensor.expose(this.canvas, world.time);
  }

  /** Draw what the dashcam sees; resolves to JPEG bytes. */
  async captureDashcam(world) {
    this.#drawDashcam(world);
    const blob = await this.sensor.canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    return new Uint8Array(await blob.arrayBuffer());
  }

  /**
   * Ground truth from the dashcam's pose. Every mesh is drawn in a flat colour
   * whose red value is its class and whose green value is the number of the
   * object it belongs to (0 = none). Drawn without anti-aliasing into a plain
   * texture, so the numbers arrive exactly. Resolves to {png, objects}.
   */
  async captureTruth(world) {
    this.#poseDashcam(world);
    const { scene, sky } = world;
    const objects = this.#detectables(world);
    const idOf = new Map();
    objects.forEach(({ root }, i) => root.traverse((m) => idOf.set(m, i + 1)));

    const materials = new Map();
    const flat = (seg, id) => {
      const key = `${seg}/${id}`;
      if (!materials.has(key)) {
        const m = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false, side: THREE.DoubleSide });
        m.color.setRGB(CLASS_ID[seg] / 255, id / 255, 0);
        materials.set(key, m);
      }
      return materials.get(key);
    };
    const saved = [];
    scene.traverse((o) => {
      if (!o.isMesh) return;
      saved.push([o, o.material, o.visible]);
      // Trees need their own shader to turn towards the camera. They count as
      // "undrivable", like the terrain and sky behind them, so leave them out.
      if (o.userData.billboard || o === sky) o.visible = false;
      else o.material = flat(o.userData.seg, idOf.get(o) ?? 0);
    });
    const { background, fog } = scene;
    scene.background = new THREE.Color().setRGB(CLASS_ID.undrivable / 255, 0, 0);
    scene.fog = null;
    const { width, height } = DASHCAM;
    const target = new THREE.WebGLRenderTarget(width, height, {
      samples: 0, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this.renderer.setRenderTarget(target);
    this.renderer.render(scene, this.dashcam);
    const pixels = new Uint8ClampedArray(width * height * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    this.renderer.setRenderTarget(null);
    target.dispose();
    for (const [o, material, visible] of saved) Object.assign(o, { material, visible });
    Object.assign(scene, { background, fog });
    for (const m of materials.values()) m.dispose();

    // WebGL counts rows from the bottom, images from the top.
    const image = new ImageData(width, height);
    for (let y = 0; y < height; y++) {
      const row = pixels.subarray(y * width * 4, (y + 1) * width * 4);
      image.data.set(row, (height - 1 - y) * width * 4);
    }
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    const picture = new OffscreenCanvas(width, height);
    picture.getContext("2d").putImageData(image, 0, 0);
    const blob = await picture.convertToBlob({ type: "image/png" });
    return {
      png: new Uint8Array(await blob.arrayBuffer()),
      objects: objects.map(({ root, box, ...rest }, i) => ({ id: i + 1, ...rest, ...box })),
    };
  }

  /** Everything a detector should find, with its full (unoccluded) box. */
  #detectables(world) {
    const out = [];
    const add = (cls, root, extra = {}, shape = root) => {
      const box = this.#screenBox(shape);
      if (box) out.push({ class: cls, root, box, ...extra });
    };
    for (const a of world.traffic.actors) if (a.object.visible) add(a.kind, a.object);
    for (const sign of world.signs) {
      sign.traverse((m) => { if (m.userData.sign) add("sign", m, m.userData.sign); });
    }
    for (const { model, state } of world.lights) add("traffic_light", model.head, { state }, model.housing);
    return out;
  }

  #screenBox(object) {
    const { width, height } = DASHCAM;
    let [x1, y1, x2, y2, near] = [Infinity, Infinity, -Infinity, -Infinity, Infinity];
    const corner = new THREE.Vector3();
    // For cars, project the corners of the model's own (rotated) box: tighter.
    const points = [];
    if (object.isMesh) {
      object.geometry.computeBoundingBox();
      eachCorner(object.geometry.boundingBox, (p) => points.push(p.applyMatrix4(object.matrixWorld)));
    } else {
      const local = localBox(object);
      eachCorner(local, (p) => points.push(p.applyMatrix4(object.matrixWorld)));
    }
    for (const p of points) {
      corner.copy(p).applyMatrix4(this.dashcam.matrixWorldInverse);
      const z = -corner.z;
      if (z < 0.5) return null; // beside or behind the camera
      near = Math.min(near, z);
      corner.copy(p).project(this.dashcam);
      const u = ((corner.x + 1) / 2) * width, v = ((1 - corner.y) / 2) * height;
      x1 = Math.min(x1, u); x2 = Math.max(x2, u);
      y1 = Math.min(y1, v); y2 = Math.max(y2, v);
    }
    const full = (x2 - x1) * (y2 - y1);
    [x1, x2] = [Math.max(x1, 0), Math.min(x2, width)];
    [y1, y2] = [Math.max(y1, 0), Math.min(y2, height)];
    if (x2 <= x1 || y2 <= y1 || (x2 - x1) * (y2 - y1) < 0.5 * full) return null;
    return { full_bbox: [x1, y1, x2, y2], distance_m: near };
  }

  /** The human's view: through the windscreen, or from behind the car. */
  drawHuman(world, egoModel) {
    const v = world.vehicle, camera = this.human;
    if (this.chase) {
      // Follow the heading with a lag, which makes the car visibly turn.
      this.smoothTheta ??= v.theta;
      const error = Math.atan2(Math.sin(v.theta - this.smoothTheta), Math.cos(v.theta - this.smoothTheta));
      this.smoothTheta += error * 0.08;
      const t = this.smoothTheta;
      camera.position.set(v.x - 6.2 * Math.cos(t), 2.7, -(v.y - 6.2 * Math.sin(t)));
      camera.lookAt(v.x + 6 * Math.cos(t), 1.0, -(v.y + 6 * Math.sin(t)));
      camera.fov = 58;
    } else {
      camera.position.copy(this.dashcam.position);
      camera.rotation.set(0, v.theta - Math.PI / 2, 0);
      camera.fov = verticalFov(75, Math.max(camera.aspect, 1));
      const p = v.pointAhead(VEHICLE.cameraAhead);
      camera.position.set(p.x, DASHCAM.heightM, -p.y);
    }
    camera.updateProjectionMatrix();
    egoModel.visible = this.chase;
    const centre = v.pointAhead(VEHICLE.wheelbase / 2);
    egoModel.position.set(centre.x, 0, -centre.y);
    egoModel.rotation.y = v.theta;
    world.aim(camera);
    this.renderer.setViewport(0, 0, this.width, this.height);
    this.renderer.render(world.scene, camera);
    egoModel.visible = false; // the dashcam must never see its own car
  }
}

function eachCorner(box, use) {
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) use(new THREE.Vector3(x, y, z));
    }
  }
}

/** Bounding box in the object's own frame, computed once. */
function localBox(object) {
  if (!object.userData.localBox) {
    const { position, rotation } = object;
    const p = position.clone(), r = rotation.clone();
    position.set(0, 0, 0);
    rotation.set(0, 0, 0);
    object.updateMatrixWorld(true);
    object.userData.localBox = new THREE.Box3().setFromObject(object, true);
    position.copy(p);
    rotation.copy(r);
    object.updateMatrixWorld(true);
  }
  return object.userData.localBox;
}
