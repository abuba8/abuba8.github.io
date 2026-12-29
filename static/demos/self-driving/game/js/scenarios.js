// Every scenario is data. To make a new one, copy an entry and edit it: no
// other file needs to change.
//
// Conventions (see route.js): s = metres along the route, d = metres to the
// LEFT of the ego lane centre. Traffic drives on the right.
//
//   route        [[length_m, radius_m], ...]   radius > 0 bends left, 0 straight
//   road.slabs   strips of asphalt [dRight, dLeft]
//   road.lines   painted lines: d, colour, style, width (m)
//   limits       speed limits: from s onwards, a sign stands there; the first
//                one also counts before its sign
//   junctions    crossing road with a stop line ("stop_sign" or "light")
//   traffic      see actors.js for the meaning of each field; variation.js
//                shifts it a little for every seed except 0

const EDGE = { colour: "white", style: "solid", width: 0.13 };

export const SCENARIOS = {
  empty: {
    title: "Empty road",
    route: [[80, 0], [160, 350], [120, 0], [180, -300], [120, 0], [140, 260], [100, 0]],
    transition: 40,
    laneWidth: 3.6,
    startSpeed: 8,
    road: {
      slabs: [[-2.9, 6.5]],
      lines: [
        { d: -1.8, ...EDGE },
        { d: 1.8, colour: "yellow", style: "dashed", width: 0.13, dash: 3, gap: 6 },
        { d: 5.4, ...EDGE },
      ],
    },
    verge: { width: 1.6, left: 6.5, right: -2.9 },
    limits: [{ s: 45, kmh: 50 }],
    scenery: { trees: 0.9, treeNear: 8, treeFar: 45, poles: true },
    traffic: [],
  },

  highway: {
    title: "Highway",
    route: [[200, 0], [350, 700], [150, 0], [350, -550], [200, 0], [300, 450], [250, 0]],
    transition: 90,
    laneWidth: 3.7,
    startSpeed: 18,
    road: {
      slabs: [[-4.6, 10.6], [18.6, 33.8]],
      lines: [
        { d: -1.85, colour: "white", style: "solid", width: 0.15 },
        { d: 1.85, colour: "white", style: "dashed", width: 0.14, dash: 4, gap: 8 },
        { d: 5.55, colour: "white", style: "dashed", width: 0.14, dash: 4, gap: 8 },
        { d: 9.25, colour: "yellow", style: "solid", width: 0.15 },
        // Opposing carriageway beyond the grass median.
        { d: 19.95, colour: "yellow", style: "solid", width: 0.15 },
        { d: 23.65, colour: "white", style: "dashed", width: 0.14, dash: 4, gap: 8 },
        { d: 27.35, colour: "white", style: "dashed", width: 0.14, dash: 4, gap: 8 },
        { d: 31.05, colour: "white", style: "solid", width: 0.15 },
      ],
    },
    verge: { width: 1.5, left: 33.8, right: -4.6 },
    // Already valid at the start; repeated, because a sign can be missed.
    limits: [{ s: 70, kmh: 80 }, { s: 250, kmh: 80 }, { s: 450, kmh: 80 }, { s: 700, kmh: 80 }, { s: 1300, kmh: 80 }],
    guardRails: [-5.6, 14.6],
    scenery: { trees: 1.0, treeNear: 9, treeFar: 60, poles: false },
    traffic: [
      { kind: "car", model: "suv", s: 75, d: 0, speed: 11 },            // slower than us: must be followed
      { kind: "car", model: "hatchback", s: 45, d: 3.7, speed: 21 },
      { kind: "car", model: "sedan", s: 120, d: 3.7, speed: 20 },
      { kind: "truck", model: "bus", s: 190, d: 0, speed: 17 },
      { kind: "car", model: "pickup", s: 160, d: 7.4, speed: 24 },
      { kind: "car", model: "hatchback", s: -30, d: 7.4, speed: 25 },
      { kind: "car", model: "sedan", s: 260, d: 21.8, speed: 23, oncoming: true },
      { kind: "car", model: "suv", s: 420, d: 25.5, speed: 21, oncoming: true },
      { kind: "truck", model: "ambulance", s: 600, d: 29.2, speed: 19, oncoming: true },
      { kind: "car", model: "hatchback", s: 780, d: 25.5, speed: 22, oncoming: true },
      { kind: "car", model: "pickup", s: 1000, d: 29.2, speed: 19, oncoming: true },
      { kind: "car", model: "sedan", s: 1300, d: 25.5, speed: 22, oncoming: true },
    ],
  },

  town: {
    title: "Town",
    route: [[130, 0], [60, 60], [90, 0], [70, -55], [150, 0], [50, 90], [130, 0], [60, -80], [110, 0]],
    transition: 22,
    laneWidth: 3.5,
    startSpeed: 0,
    road: {
      slabs: [[-2.2, 5.7]],
      lines: [
        { d: -1.75, ...EDGE },
        { d: 1.75, colour: "white", style: "dashed", width: 0.13, dash: 3, gap: 4.5 },
        { d: 5.25, ...EDGE },
      ],
      kerbs: { right: -2.2, left: 5.7, pavement: 4.4 },
    },
    verge: null,
    // Repeated for an autopilot that was not watching yet at the first one.
    limits: [{ s: 25, kmh: 50 }, { s: 150, kmh: 50 }, { s: 300, kmh: 30 }, { s: 480, kmh: 30 }],
    junctions: [
      { s: 250, kind: "stop_sign", width: 7 },
      { s: 560, kind: "light", width: 8, green: 11, yellow: 3, red: 9, phase: 2 },
    ],
    // Bays cut into the right-hand pavement, `width` metres deep.
    parking: [{ s0: 88, s1: 122, width: 2.2 }, { s0: 625, s1: 655, width: 2.2 }],
    scenery: { buildings: true, trees: 0.5, treeNear: 7, treeFar: 60, lamps: true },
    traffic: [
      { kind: "car", model: "hatchback", s: 101, d: -3.25, speed: 0 },   // parked
      { kind: "car", model: "suv", s: 109, d: -3.3, speed: 0 },
      { kind: "car", model: "sedan", s: 640, d: -3.25, speed: 0 },
      { kind: "car", model: "sedan", s: 210, d: 3.5, speed: 10, oncoming: true },
      { kind: "car", model: "suv", s: 420, d: 3.5, speed: 9, oncoming: true },
      { kind: "car", model: "pickup", s: 700, d: 3.5, speed: 9, oncoming: true },
      { kind: "truck", model: "bus", s: 900, d: 3.5, speed: 8, oncoming: true },
      { kind: "cyclist", s: 330, d: 4.6, speed: 4.5, oncoming: true },
      // Steps off the kerb when the ego car comes within `trigger` metres.
      { kind: "pedestrian", crossing: true, s: 425, d: -3.3, toD: 7.4, speed: 1.4, trigger: 34 },
      { kind: "pedestrian", s: 60, d: -5.4, speed: 1.3 },
      { kind: "pedestrian", s: 150, d: 8.1, speed: 1.2, oncoming: true },
      { kind: "pedestrian", s: 380, d: 8.4, speed: 1.3 },
      { kind: "pedestrian", s: 500, d: -5.2, speed: 1.2, oncoming: true },
    ],
  },

  curves: {
    title: "Country road",
    route: [[70, 0], [90, 110], [40, 0], [100, -85], [60, 0], [110, 75], [30, 0], [120, -100],
            [80, 0], [90, 140], [70, -80], [90, 0]],
    transition: 28,
    laneWidth: 3.5,
    startSpeed: 8,
    road: {
      slabs: [[-2.35, 5.85]],
      lines: [
        { d: -1.75, ...EDGE },
        { d: 1.86, colour: "yellow", style: "solid", width: 0.12 },
        { d: 1.64, colour: "yellow", style: "solid", width: 0.12 },
        { d: 5.25, ...EDGE },
      ],
    },
    verge: { width: 1.4, left: 5.85, right: -2.35 },
    limits: [{ s: 20, kmh: 50 }],
    scenery: { trees: 1.5, treeNear: 6.5, treeFar: 50, poles: true },
    traffic: [
      { kind: "car", model: "hatchback", s: 260, d: 3.5, speed: 13, oncoming: true },
      { kind: "car", model: "pickup", s: 620, d: 3.5, speed: 12, oncoming: true },
      { kind: "cyclist", s: 420, d: 4.7, speed: 5, oncoming: true },
      { kind: "car", model: "suv", s: 900, d: 3.5, speed: 13, oncoming: true },
    ],
  },
};
