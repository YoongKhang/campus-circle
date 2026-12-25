/*
  Campus life: a few students walk across the plaza in the welcome, log in and sign up pages.

  The big picture (/img/campus-scene.webp) is a still image with the walkers taken out. This
  script draws the walkers on a canvas that sits between the picture and the page, so they
  appear to walk through the scene. Each student is a small cut-out from /img/walkers.webp
  (8 students x 2 directions x 24 steps), drawn with a sun shadow.

  The picture is made with the "cover" setting, so this file repeats the same maths to find
  where each spot of the plaza lands in the window. The camera numbers below are the ones the
  picture was made with.

  People who ask their device for less motion get still students.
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
  var CELL_W = 72, CELL_H = 102;       // one step, as drawn in the sheet
  var DETAIL = 1.5;                    // the sheet has 1.5 times the detail of the picture
  var FEET_X = 24, FEET_Y = 62;        // where the feet are, in picture pixels inside the cell
  var REF_HEIGHT = 54.5;               // how tall the student is in the cell, in picture pixels
  var PERSON_HEIGHT = 1.25 * 1.75;     // metres
  var VARIANTS = 8, STEPS = 24;
  var STRIDE = 1.4 / STEPS;            // metres walked per step picture. It fits the legs in the sheet, so the feet do not slide
  var SUN = { x: 1.1667, z: 1.8333 };  // where a shadow falls, per metre of height

  // Where the students walk. Each lane is a line across the plaza (z) from x0 to x1 metres.
  // "behind" lanes pass behind the study pavilion and benches, so a cut-out of those is drawn on top.
  // A friend walks 0.75 metres beside a student (on z), and the lanes leave room for that.
  var LANES = [
    { z: -9.9, x0: -34, x1: 60, dir: 1, count: 5, behind: true },
    { z: -11.5, x0: -33, x1: 59, dir: -1, count: 5, behind: true },
    { z: -22.9, x0: -23, x1: 46, dir: -1, count: 3, behind: false },
    { z: -24.0, x0: -22, x1: 45, dir: 1, count: 3, behind: false }
  ];
  var OCCLUDER = { src: '/img/walkers-front.webp', top: 806, height: 284 };

  // Every student has their own speed and their own line inside the lane, and some walk in pairs.
  var walkers = [];
  function between(a, b) { return a + Math.random() * (b - a); }
  LANES.forEach(function (lane) {
    var span = lane.x1 - lane.x0;
    for (var i = 0; i < lane.count; i++) {
      var speed = between(1.15, 1.5) * lane.dir;
      var x = lane.x0 + ((i + Math.random() * 0.6) / lane.count) * span;
      var z = lane.z + between(0, 0.2);
      var variant = (walkers.length * 3 + Math.floor(Math.random() * 3)) % VARIANTS;
      walkers.push({ lane: lane, speed: speed, x: x, z: z, variant: variant });
      if (Math.random() < 0.3) { // a friend beside them, at the same speed
        walkers.push({
          lane: lane, speed: speed, x: x + between(-0.3, 0.3), z: z + 0.75,
          variant: (variant + 1 + Math.floor(Math.random() * (VARIANTS - 1))) % VARIANTS
        });
      }
    }
  });

  // --- Canvas -------------------------------------------------------------------------
  var canvas = document.createElement('canvas');
  canvas.className = 'campus-life';
  canvas.setAttribute('aria-hidden', 'true');
  main.insertBefore(canvas, main.firstChild);
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var sheet = new Image(), occluder = new Image(), ready = 0;
  var footSpot = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  footSpot.addColorStop(0, 'rgba(38, 26, 62, 0.42)');
  footSpot.addColorStop(1, 'rgba(38, 26, 62, 0)');
  var shadowSheet;
  sheet.onload = occluder.onload = function () { ready++; if (ready === 2) start(); };
  sheet.onerror = occluder.onerror = function () { canvas.remove(); };
  sheet.src = '/img/walkers.webp';
  occluder.src = OCCLUDER.src;

  var view = { w: 0, h: 0, dpr: 1, s: 1, ox: 0, oy: 0 };
  function resize() {
    var r = main.getBoundingClientRect();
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

  // A dark copy of the whole sheet, for the shadows on the ground.
  function makeShadowSheet() {
    var c = document.createElement('canvas');
    c.width = sheet.width; c.height = sheet.height;
    var g = c.getContext('2d');
    g.drawImage(sheet, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = 'rgba(38, 26, 62, 0.40)';
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  function drawWalker(w) {
    var z = w.z;
    var feet = project(w.x, 0, z), head = project(w.x, PERSON_HEIGHT, z);
    var k = (feet[1] - head[1]) / REF_HEIGHT;       // how big, compared with the cut-out
    var q = k * view.s;                             // cut-out pixel -> canvas pixel
    var fx = view.ox + feet[0] * view.s, fy = view.oy + feet[1] * view.s;
    if (fx < -80 * q || fx > canvas.width + 80 * q || fy < -20 * q || fy > canvas.height + 140 * q) return;
    var dir = w.speed > 0 ? 1 : -1;
    var step = Math.floor(w.travel / STRIDE) % STEPS;
    var col = (dir > 0 ? 0 : STEPS) + step;
    var sw = CELL_W / DETAIL, sh = CELL_H / DETAIL;           // the cell in picture pixels

    // a soft dark spot under the feet, so that they touch the ground
    ctx.save();
    ctx.translate(fx, fy - 1.5 * q);
    ctx.scale(15 * q, 6 * q);
    ctx.fillStyle = footSpot;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    // the sun shadow: the cut-out, darkened, flattened onto the ground
    var tip = project(w.x + SUN.x * PERSON_HEIGHT, 0, z + SUN.z * PERSON_HEIGHT);
    var vx = (tip[0] - feet[0]) * view.s, vy = (tip[1] - feet[1]) * view.s;
    ctx.save();
    ctx.setTransform(q, 0, -vx / REF_HEIGHT, -vy / REF_HEIGHT,
      fx - FEET_X * q + FEET_Y * vx / REF_HEIGHT, fy + FEET_Y * vy / REF_HEIGHT);
    ctx.drawImage(shadowSheet, col * CELL_W, w.variant * CELL_H, CELL_W, CELL_H, 0, 0, sw, sh);
    ctx.restore();

    ctx.drawImage(sheet, col * CELL_W, w.variant * CELL_H, CELL_W, CELL_H,
      fx - FEET_X * q, fy - FEET_Y * q, sw * q, sh * q);
  }

  function frame() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // farthest first, so nearer students cover farther ones
    var order = walkers.slice().sort(function (a, b) { return b.z - a.z; });
    var drawnOccluder = false;
    order.forEach(function (w) {
      if (!w.lane.behind && !drawnOccluder) { drawFront(); drawnOccluder = true; }
      drawWalker(w);
    });
    if (!drawnOccluder) drawFront();
  }

  // the pavilion, benches and the people on them, copied from the picture, on top of the lanes behind them
  function drawFront() {
    ctx.drawImage(occluder, view.ox, view.oy + OCCLUDER.top * view.s, IMG_W * view.s, OCCLUDER.height * view.s);
  }

  var last = 0, running = false;
  function tick(now) {
    if (!running) return;
    var dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    walkers.forEach(function (w) {
      var d = w.speed * dt;
      w.x += d; w.travel = (w.travel || 0) + Math.abs(d);
      var lane = w.lane;
      if (w.x > lane.x1) w.x = lane.x0; else if (w.x < lane.x0) w.x = lane.x1;
    });
    frame();
    requestAnimationFrame(tick); // in a hidden tab the browser pauses this by itself
  }

  function start() {
    shadowSheet = makeShadowSheet();
    resize();
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    walkers.forEach(function (w) { w.travel = Math.random() * 10; });
    if (calm && calm.matches) { frame(); } else { running = true; requestAnimationFrame(tick); }
    var pending = 0;
    function again() {
      if (pending) return;
      pending = requestAnimationFrame(function () { pending = 0; resize(); if (!running) frame(); });
    }
    window.addEventListener('resize', again);
    if (window.ResizeObserver) new ResizeObserver(again).observe(main);
  }
})();
