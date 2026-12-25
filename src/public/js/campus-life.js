/*
  Campus life: students walk, cycle, ride a scooter and walk a dog across the plaza in the
  welcome, log in and sign up pages.

  The big picture (/img/campus-scene.webp) is a still image, with the people who sit. This
  script draws everyone who moves on a canvas that sits between the picture and the page, so
  they appear to move through the scene. Each one is a small cut-out, drawn with a sun shadow:
    /img/walkers.webp  8 students on foot x 2 directions x 24 steps
    /img/riders.webp   4 bicycles, 2 scooters and 1 dog walker x 2 directions x 24 steps

  The picture is made with the "cover" setting, so this file repeats the same maths to find
  where each spot of the plaza lands in the window. The camera numbers below are the ones the
  picture was made with.

  People who ask their device for less motion get still people.
  Nothing here is needed to use the site, so any problem just leaves the picture as it is.
*/
(function () {
  'use strict';

  var main = document.querySelector('main');
  if (!main || !document.body.className.match(/layout-(hero|split)/)) return;

  // --- The picture and its camera -------------------------------------------------
  var IMG_W = 1920, IMG_H = 1230, FOCUS_Y = 0.82; // FOCUS_Y: "center 82%" in the style sheet
  var CAM = {
    ro: [8, 26, -50],
    fw: [0.10478351413485067, -0.22266496753655765, 0.9692475057473686],
    rt: [0.9942070475658492, 0, -0.10748184298009181],
    up: [0.023932441077931528, 0.9748950262627991, 0.22137507997086664],
    fovk: 0.6248693519093275, asp: IMG_W / IMG_H, sx: -0.05
  };
  // world point (x, y up, z) -> position in the 1920 x 1230 picture
  function project(x, y, z) {
    var dx = x - CAM.ro[0], dy = y - CAM.ro[1], dz = z - CAM.ro[2];
    var zc = dx * CAM.fw[0] + dy * CAM.fw[1] + dz * CAM.fw[2];
    var xr = (dx * CAM.rt[0] + dy * CAM.rt[1] + dz * CAM.rt[2]) / zc;
    var yu = (dx * CAM.up[0] + dy * CAM.up[1] + dz * CAM.up[2]) / zc;
    return [(xr / (2 * CAM.fovk * CAM.asp) + 0.5 - CAM.sx) * IMG_W, (0.5 - yu / (2 * CAM.fovk)) * IMG_H];
  }

  // --- The cut-outs -----------------------------------------------------------------
  // cellW, cellH: one cell, as drawn in the sheet. cols: how many cells side by side. feetX: where
  // the feet (or the middle of the wheels) are, in picture pixels inside the cell.
  var SHEETS = {
    walkers: { src: '/img/walkers.webp', cellW: 72, cellH: 102, cols: 48, feetX: 24 },
    riders: { src: '/img/riders.webp', cellW: 132, cellH: 102, cols: 24, feetX: 44 }
  };
  var DETAIL = 1.5;                    // the sheets have 1.5 times the detail of the picture
  var FEET_Y = 62;                     // the ground, in picture pixels inside the cell
  var REF_HEIGHT = 54.5;               // how tall a person is in the cell, in picture pixels
  var PERSON_HEIGHT = 1.25 * 1.75;     // metres
  var SUN = { x: 1.1667, z: 1.8333 };  // where a shadow falls, per metre of height

  // first: the first cell of each person, counted from 0. Each person has "steps" cells going to the
  // right, and then as many going to the left. metres: how far one set of steps goes. It fits the
  // legs and the wheels, so that nothing slides. spot: half the width of the dark spot below them.
  var KINDS = {
    walk: { sheet: 'walkers', first: [0, 48, 96, 144, 192, 240, 288, 336], steps: 24, metres: 1.4, spot: 15 },
    bicycle: { sheet: 'riders', first: [0, 48, 96, 144], steps: 24, metres: 5.26, spot: 34 }, // two turns of the wheels
    dog: { sheet: 'riders', first: [192], steps: 24, metres: 1.4, spot: 24 },
    scooter: { sheet: 'riders', first: [240, 242], steps: 1, metres: 1, spot: 24 } // stands still on it
  };

  // Where they go. Each lane is a line across the plaza (z) from x0 to x1 metres. The farthest
  // lanes are drawn first, and "level" says when: 0 behind the benches, 1 behind the study
  // pavilion, 2 in front of everything. After levels 0 and 1, a cut-out of the things in front
  // is drawn on top (see FRONTS).
  // "ride" lanes: one speed for all, so that nobody rides through somebody else.
  // "walk" lanes: a friend may walk 0.75 metres beside a student (on z), so there is room for that.
  var LANES = [
    { z: -6.2, x0: -43, x1: 66, dir: 1, level: 0, ride: ['bicycle', 'scooter', 'bicycle'] },
    { z: -9.9, x0: -39, x1: 60, dir: 1, level: 1, count: 5, dog: true },
    { z: -11.5, x0: -38, x1: 59, dir: -1, level: 1, count: 5 },
    { z: -22.45, x0: -28, x1: 48, dir: -1, level: 2, ride: ['bicycle', 'scooter', 'bicycle'] },
    { z: -24.0, x0: -27, x1: 45, dir: 1, level: 2, count: 4 }
  ];
  // Copied from the picture: what stands in front of level 0, and in front of level 1.
  // Places and sizes in the 1920 x 1230 picture.
  var FRONTS = [
    { src: '/img/benches-front.webp', left: 680, top: 880, width: 1028, height: 100 },
    { src: '/img/walkers-front.webp', left: 0, top: 806, width: IMG_W, height: 284 }
  ];

  function between(a, b) { return a + Math.random() * (b - a); }
  function shuffled(list) {
    return list.map(function (item) { return [Math.random(), item]; })
      .sort(function (a, b) { return a[0] - b[0]; })
      .map(function (pair) { return pair[1]; });
  }

  // Everyone who moves. Two people in view should not look the same, so each kind deals out its
  // people like cards, and starts again when there are none left.
  var people = [], cards = {};
  function add(kind, lane, speed, x, z) {
    if (!cards[kind] || !cards[kind].length) cards[kind] = shuffled(KINDS[kind].first);
    people.push({ kind: KINDS[kind], first: cards[kind].pop(), lane: lane, speed: speed, x: x, z: z, travel: between(0, 10) });
  }
  LANES.forEach(function (lane) {
    var span = lane.x1 - lane.x0, i, x;
    if (lane.ride) {
      var rideSpeed = between(3.1, 3.7) * lane.dir;
      for (i = 0; i < lane.ride.length; i++) {
        x = lane.x0 + ((i + Math.random() * 0.6) / lane.ride.length) * span;
        add(lane.ride[i], lane, rideSpeed, x, lane.z);
      }
      return;
    }
    // On foot, everyone has their own speed and their own line inside the lane, and some walk in pairs.
    for (i = 0; i < lane.count; i++) {
      var speed = between(1.15, 1.5) * lane.dir;
      x = lane.x0 + ((i + Math.random() * 0.6) / lane.count) * span;
      var z = lane.z + between(0, 0.2);
      if (lane.dog && i === 2) {
        add('dog', lane, speed, x, z);
        continue;
      }
      add('walk', lane, speed, x, z);
      if (Math.random() < 0.3) add('walk', lane, speed, x + between(-0.3, 0.3), z + 0.75); // a friend beside them
    }
  });

  // --- Canvas -------------------------------------------------------------------------
  var canvas = document.createElement('canvas');
  canvas.className = 'campus-life';
  canvas.setAttribute('aria-hidden', 'true');
  main.insertBefore(canvas, main.firstChild);
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var footSpot = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  footSpot.addColorStop(0, 'rgba(38, 26, 62, 0.42)');
  footSpot.addColorStop(1, 'rgba(38, 26, 62, 0)');

  // Load the four pictures, and start when all of them are here.
  var waiting = [SHEETS.walkers, SHEETS.riders].concat(FRONTS), toLoad = waiting.length;
  waiting.forEach(function (item) {
    item.image = new Image();
    item.image.onload = function () { toLoad--; if (toLoad === 0) start(); };
    item.image.onerror = function () { canvas.remove(); };
    item.image.src = item.src;
  });

  var view = { w: 0, h: 0, dpr: 1, s: 1, ox: 0, oy: 0 };
  function resize() {
    var r = canvas.getBoundingClientRect(); // the size of the window, see app.css
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = r.width; view.h = r.height; view.dpr = dpr;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    // the same rule as: background-size: cover; background-position: center 82%
    view.s = Math.max(r.width / IMG_W, r.height / IMG_H) * dpr;
    view.ox = (canvas.width - IMG_W * view.s) * 0.5;
    view.oy = (canvas.height - IMG_H * view.s) * FOCUS_Y;
    ctx.imageSmoothingQuality = 'high'; // smooth edges when the cut-outs are drawn small (a new size resets it)
  }

  // A dark copy of a sheet, for the shadows on the ground. Half the size is enough for a soft
  // shadow, and it needs only a quarter of the memory.
  function makeShadows(image) {
    var c = document.createElement('canvas');
    c.width = image.width / 2; c.height = image.height / 2;
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = 'rgba(38, 26, 62, 0.40)';
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  function drawPerson(w) {
    var z = w.z, sheet = SHEETS[w.kind.sheet];
    var feet = project(w.x, 0, z), head = project(w.x, PERSON_HEIGHT, z);
    var k = (feet[1] - head[1]) / REF_HEIGHT;       // how big, compared with the cut-out
    var q = k * view.s;                             // cut-out pixel -> canvas pixel
    var fx = view.ox + feet[0] * view.s, fy = view.oy + feet[1] * view.s;
    // Not in the window. On the left we wait longer: the long shadow is still in the window.
    if (fx < -230 * q || fx > canvas.width + 80 * q || fy < -20 * q || fy > canvas.height + 140 * q) return;
    var dir = w.speed > 0 ? 1 : -1;
    var step = Math.floor(w.travel / w.kind.metres * w.kind.steps) % w.kind.steps;
    var cell = w.first + (dir > 0 ? 0 : w.kind.steps) + step;
    var cw = sheet.cellW, ch = sheet.cellH;
    var cx = (cell % sheet.cols) * cw, cy = Math.floor(cell / sheet.cols) * ch; // where it is in the sheet
    var sw = cw / DETAIL, sh = ch / DETAIL;         // the cell in picture pixels

    // a soft dark spot under the feet or the wheels, so that they touch the ground
    ctx.save();
    ctx.translate(fx, fy - 1.5 * q);
    ctx.scale(w.kind.spot * q, 6 * q);
    ctx.fillStyle = footSpot;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    // the sun shadow: the cut-out, darkened, flattened onto the ground
    var tip = project(w.x + SUN.x * PERSON_HEIGHT, 0, z + SUN.z * PERSON_HEIGHT);
    var vx = (tip[0] - feet[0]) * view.s, vy = (tip[1] - feet[1]) * view.s;
    ctx.save();
    ctx.setTransform(q, 0, -vx / REF_HEIGHT, -vy / REF_HEIGHT,
      fx - sheet.feetX * q + FEET_Y * vx / REF_HEIGHT, fy + FEET_Y * vy / REF_HEIGHT);
    ctx.drawImage(sheet.shadows, cx / 2, cy / 2, cw / 2, ch / 2, 0, 0, sw, sh);
    ctx.restore();

    ctx.drawImage(sheet.image, cx, cy, cw, ch,
      fx - sheet.feetX * q, fy - FEET_Y * q, sw * q, sh * q);
  }

  function frame() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (var level = 0; level < 3; level++) {
      // farthest first, so that nearer people cover farther ones
      people.filter(function (w) { return w.lane.level === level; })
        .sort(function (a, b) { return b.z - a.z; })
        .forEach(drawPerson);
      if (FRONTS[level]) drawFront(FRONTS[level]);
    }
  }

  // benches, people who sit, the pavilion and lamp posts, copied from the picture, on top of
  // the people behind them
  function drawFront(f) {
    ctx.drawImage(f.image, view.ox + f.left * view.s, view.oy + f.top * view.s, f.width * view.s, f.height * view.s);
  }

  var last = 0, running = false;
  function tick(now) {
    if (!running) return;
    var dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    people.forEach(function (w) {
      var d = w.speed * dt;
      w.x += d; w.travel += Math.abs(d);
      var lane = w.lane;
      if (w.x > lane.x1) w.x = lane.x0; else if (w.x < lane.x0) w.x = lane.x1;
    });
    frame();
    requestAnimationFrame(tick); // in a hidden tab the browser pauses this by itself
  }

  function start() {
    SHEETS.walkers.shadows = makeShadows(SHEETS.walkers.image);
    SHEETS.riders.shadows = makeShadows(SHEETS.riders.image);
    resize();
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    if (calm && calm.matches) { frame(); } else { running = true; requestAnimationFrame(tick); }
    var pending = 0;
    function again() {
      if (pending) return;
      pending = requestAnimationFrame(function () { pending = 0; resize(); frame(); });
    }
    window.addEventListener('resize', again);
    if (window.ResizeObserver) new ResizeObserver(again).observe(canvas);
  }
})();
