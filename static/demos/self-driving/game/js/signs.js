// German road signs and traffic lights, drawn to the official proportions.
// The classifier was trained on photographs of exactly these signs (GTSRB).

import * as THREE from "three";
import { canvas, toTexture } from "./textures.js";

const RED = "#b3141c", WHITE = "#eeeeea", BLACK = "#151515";
const SIZE = 256;
const UNLIT = "undrivable"; // class of all street furniture in the mask

/** Load the font (Barlow, close to the DIN 1451 of real signs) before drawing digits (canvas falls back silently). */
export async function loadSignFont() {
  const font = new FontFace("SignFont", "url(assets/fonts/barlow-latin-600-normal.woff2)");
  document.fonts.add(await font.load());
}

function face(draw) {
  const c = canvas(SIZE, SIZE);
  const ctx = c.getContext("2d");
  ctx.save();
  ctx.scale(SIZE, SIZE); // draw in units of the sign's width
  draw(ctx);
  ctx.restore();
  return ctx;
}

const finish = (ctx) => toTexture(ctx.canvas, { repeat: false, anisotropy: 4 });

/**
 * Write text into a box given in units of the sign's width, stretching it to
 * fit. Drawn at real pixel size: at a font size below 1 px, Chrome's text
 * measurements are rounded to nonsense.
 */
function fitText(ctx, text, colour, width, height) {
  ctx.font = "200px SignFont";
  const m = ctx.measureText(text);
  ctx.fillStyle = colour;
  ctx.save();
  ctx.translate(SIZE / 2, SIZE / 2);
  ctx.scale((width * SIZE) / m.width, (height * SIZE) / m.actualBoundingBoxAscent);
  ctx.textAlign = "center";
  ctx.fillText(text, 0, m.actualBoundingBoxAscent / 2);
  ctx.restore();
}

function speedLimitFace(kmh) {
  const ctx = face((c) => {
    c.fillStyle = WHITE;
    c.fillRect(0, 0, 1, 1);
    c.lineWidth = 0.15; // the red ring is 15 % of the diameter
    c.strokeStyle = RED;
    c.beginPath();
    c.arc(0.5, 0.5, 0.415, 0, 2 * Math.PI);
    c.stroke();
  });
  fitText(ctx, String(kmh), BLACK, 0.52, 0.37);
  return finish(ctx);
}

function octagon(ctx, r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 8) * (2 * i + 1);
    ctx.lineTo(0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a));
  }
  ctx.closePath();
}

function stopFace() {
  const ctx = face((c) => {
    c.fillStyle = WHITE;
    c.fillRect(0, 0, 1, 1);
    c.fillStyle = RED;
    octagon(c, 0.505);
    c.fill();
  });
  fitText(ctx, "STOP", WHITE, 0.8, 0.33);
  return finish(ctx);
}

function yieldFace() {
  return finish(face((ctx) => {
    ctx.fillStyle = RED;
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = WHITE;
    ctx.beginPath();
    ctx.moveTo(0.17, 0.165);
    ctx.lineTo(0.83, 0.165);
    ctx.lineTo(0.5, 0.735);
    ctx.closePath();
    ctx.fill();
  }));
}

/** Plate outlines in a unit square centred on the origin. */
function plateShape(kind) {
  const shape = new THREE.Shape();
  if (kind === "stop") {
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI / 8) * (2 * i + 1), r = 0.541;
      if (i === 0) shape.moveTo(r * Math.cos(a), r * Math.sin(a));
      else shape.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
  } else if (kind === "yield") {
    shape.moveTo(-0.5, 0.433).lineTo(0, -0.433).lineTo(0.5, 0.433);
  } else {
    shape.absarc(0, 0, 0.5, 0, 2 * Math.PI);
  }
  return shape;
}

const faces = new Map();
const cached = (key, make) => faces.get(key) ?? (faces.set(key, make()), faces.get(key));

const steel = new THREE.MeshLambertMaterial({ color: 0x8b8f92 });
const dark = new THREE.MeshLambertMaterial({ color: 0x17191a, side: THREE.DoubleSide });

function mesh(geometry, material, x, y, z, parent) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.userData.seg = UNLIT;
  parent.add(m);
  return m;
}

/**
 * A sign on a pole. The group's origin is the foot of the pole; the sign faces
 * the -X direction of the group, towards a driver travelling along +X.
 * kind: "stop" | "yield" | "speed_limit"
 */
export function buildSign(kind, { kmh = 50, size = 0.7, height = 2.2 } = {}) {
  const group = new THREE.Group();
  mesh(new THREE.CylinderGeometry(0.03, 0.03, height + size / 2, 8), steel, 0, (height + size / 2) / 2, 0, group);
  const texture = kind === "speed_limit" ? cached(`limit${kmh}`, () => speedLimitFace(kmh))
    : cached(kind, kind === "stop" ? stopFace : yieldFace);
  const plate = new THREE.ShapeGeometry(plateShape(kind), 32);
  // ShapeGeometry uses x, y as uv; shift them into 0..1.
  const uv = plate.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + 0.5, uv.getY(i) + 0.5);
  const front = mesh(plate, new THREE.MeshLambertMaterial({ map: texture }), -0.05, height, 0, group);
  front.scale.setScalar(size);
  front.rotation.y = -Math.PI / 2; // +Z (the shape's front) -> -X
  const back = mesh(plate, steel, -0.04, height, 0, group);
  back.scale.setScalar(size);
  back.rotation.y = Math.PI / 2;
  front.userData.sign = { kind, kmh: kind === "speed_limit" ? kmh : null, size };
  return group;
}

const LAMPS = [
  { name: "red", y: 0.36, on: 0xff2a1a, off: 0x3a0f0c },
  { name: "yellow", y: 0, on: 0xffb21c, off: 0x3a2b0c },
  { name: "green", y: -0.36, on: 0x25f0a0, off: 0x0c3024 },
];

/**
 * Three-lamp traffic light on a pole, facing -X like the signs. Lamps of 30 cm,
 * the large standard size, in front of the usual black backing board.
 */
export class TrafficLightModel {
  constructor({ height = 2.7 } = {}) {
    this.group = new THREE.Group();
    const top = height + 0.7;
    mesh(new THREE.CylinderGeometry(0.06, 0.07, top, 10), steel, 0.2, top / 2, 0, this.group);
    this.head = new THREE.Group();
    this.head.position.y = height;
    this.group.add(this.head);
    this.housing = mesh(new THREE.BoxGeometry(0.26, 1.18, 0.44), dark, 0, 0, 0, this.head);
    mesh(new THREE.BoxGeometry(0.03, 1.4, 0.7), dark, 0.13, 0, 0, this.head);
    const lens = new THREE.CircleGeometry(0.15, 24);
    // Half a tube above each lamp shades it from the sun.
    const hood = new THREE.CylinderGeometry(0.17, 0.17, 0.2, 16, 1, true, Math.PI * 0.5, Math.PI);
    this.lamps = LAMPS.map((lamp) => {
      const material = new THREE.MeshBasicMaterial({ color: lamp.off, toneMapped: false });
      const disc = mesh(lens, material, -0.135, lamp.y, 0, this.head);
      disc.rotation.y = -Math.PI / 2;
      mesh(hood, dark, -0.23, lamp.y, 0, this.head).rotation.z = Math.PI / 2;
      return { ...lamp, material };
    });
  }

  setState(state) {
    for (const lamp of this.lamps) lamp.material.color.set(lamp.name === state ? lamp.on : lamp.off);
  }
}
