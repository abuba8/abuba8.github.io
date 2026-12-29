// Loads the GLB files once and hands out cheap copies.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

const gltfs = new Map(), skins = new Map();

const loadGltf = (name) => {
  if (!gltfs.has(name)) gltfs.set(name, new GLTFLoader().loadAsync(`assets/models/${name}.glb`));
  return gltfs.get(name);
};

const loadSkin = (name) => {
  if (!skins.has(name)) {
    skins.set(name, new THREE.TextureLoader().loadAsync(`assets/skins/${name}.jpg`).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    }));
  }
  return skins.get(name);
};

function prepare(object, castShadow = true) {
  object.traverse((m) => {
    if (!m.isMesh) return;
    m.castShadow = castShadow;
    m.userData.seg = "movable";
    m.material.envMapIntensity = 0.55;
  });
}

/** A car model facing +X. `colour` picks another paint job, if there is one. */
export async function carModel(name, colour) {
  const gltf = await loadGltf(name);
  const object = gltf.scene.clone(true);
  prepare(object);
  if (colour) {
    const skin = await loadSkin(`${name}_${colour}`);
    object.traverse((m) => {
      if (!m.isMesh || /wheel|interior|window/i.test(m.material.name)) return;
      m.material = m.material.clone();
      m.material.map = skin;
    });
  }
  const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
  return { object, length: size.x, height: size.y, width: size.z };
}

/**
 * A walking person facing +X. `setPhase(metres)` poses the legs for a distance
 * walked, so the feet never slide and the pose depends only on the simulation.
 */
export async function personModel(name) {
  const gltf = await loadGltf(name);
  const object = cloneSkinned(gltf.scene);
  prepare(object);
  const mixer = new THREE.AnimationMixer(object);
  const clip = gltf.animations[0];
  mixer.clipAction(clip).play();
  const walkSpeed = 1.35; // m/s at which the recorded walk looks natural
  const setPhase = (metres) => mixer.setTime((metres / walkSpeed) % clip.duration);
  setPhase(0.2);
  // Culling uses the bounding sphere of the first pose; leave room for others.
  object.updateMatrixWorld(true);
  object.traverse((m) => {
    if (!m.isSkinnedMesh) return;
    m.computeBoundingSphere();
    m.boundingSphere.radius *= 1.3;
  });
  return { object, setPhase, length: 0.5, width: 0.55, height: 1.78 };
}
