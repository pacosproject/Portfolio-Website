// Arcade particle character: pure p5.js (no three.js).
// Needs character.obj next to this file. Hover (or touch) to scatter the points.

const N = 14000;
const FOV_TAN = Math.tan(Math.PI / 8);   // 45 degree vertical field of view
const CAM_Z = 7;                          // camera sits at (0, 0, 7) looking down -z
const palette = [0xff004d, 0xffa300, 0xffec27, 0x00e436, 0x29adff, 0xff77a8, 0x83769c, 0xffffff]
  .map(h => [(h >> 16) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]);

let model;
let img, buf, zbuf, BG;                   // software-rendered frame + depth buffer
let home, pos, vel, timer, baseCol, col;
let time = 0, angle = 0;
let hover = false;

function preload() {
  model = loadModel('character.obj', false);
}

function setup() {
  createCanvas(600, 600);
  pixelDensity(1);
  makeBuffers();
  buildParticles(model);
}

function draw() {
  const dt = Math.min(deltaTime / 1000, 0.05);
  time += dt;
  angle = Math.sin(time * 0.4) * 0.5;     // slow turntable sway
  updateParticles(dt);
  renderParticles();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  makeBuffers();
}

function makeBuffers() {
  img = drawingContext.createImageData(width, height);
  buf = new Uint32Array(img.data.buffer);
  zbuf = new Float32Array(width * height);
  BG = ((255 << 24) | (26 << 16) | (10 << 8) | 10) >>> 0;   // 0x0a0a1a
}

// pointer state (return false on touch so the page doesn't scroll)
function mouseMoved()   { hover = true; }
function mouseDragged() { hover = true; }
function touchStarted() { hover = true; return false; }
function touchMoved()   { hover = true; return false; }
function touchEnded()   { hover = false; return false; }
document.documentElement.addEventListener('mouseleave', () => { hover = false; });

// --- turn the model's surface into N points ---
function buildParticles(model) {
  const V = model.vertices, F = model.faces;

  // bounds -> centre and fit to a height of 3.6 units
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of V) {
    lo[0] = Math.min(lo[0], v.x); hi[0] = Math.max(hi[0], v.x);
    lo[1] = Math.min(lo[1], v.y); hi[1] = Math.max(hi[1], v.y);
    lo[2] = Math.min(lo[2], v.z); hi[2] = Math.max(hi[2], v.z);
  }
  const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2, cz = (lo[2] + hi[2]) / 2;
  const fit = 3.6 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);

  // triangle normals + running area total, so big triangles get more points
  const normals = [], cumArea = [];
  let total = 0;
  for (const [a, b, c] of F) {
    const A = V[a], B = V[b], C = V[c];
    const e1x = B.x - A.x, e1y = B.y - A.y, e1z = B.z - A.z;
    const e2x = C.x - A.x, e2y = C.y - A.y, e2z = C.z - A.z;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    total += len / 2;
    normals.push([nx / (len || 1), ny / (len || 1), nz / (len || 1)]);
    cumArea.push(total);
  }

  home = new Float32Array(N * 3); pos = new Float32Array(N * 3); vel = new Float32Array(N * 3);
  baseCol = new Float32Array(N * 3); col = new Float32Array(N * 3); timer = new Float32Array(N);

  const L = Math.hypot(0.5, 0.8, 0.6), light = [0.5 / L, 0.8 / L, 0.6 / L];
  for (let i = 0; i < N; i++) {
    // pick a triangle (binary search on area), then a random point inside it
    const r = Math.random() * total;
    let a = 0, b = F.length - 1;
    while (a < b) { const mid = (a + b) >> 1; if (cumArea[mid] < r) a = mid + 1; else b = mid; }
    const [i0, i1, i2] = F[a], A = V[i0], B = V[i1], C = V[i2];
    let u = Math.random(), w = Math.random();
    if (u + w > 1) { u = 1 - u; w = 1 - w; }
    const x = (A.x + (B.x - A.x) * u + (C.x - A.x) * w - cx) * fit;
    const y = (A.y + (B.y - A.y) * u + (C.y - A.y) * w - cy) * fit;
    const z = (A.z + (B.z - A.z) * u + (C.z - A.z) * w - cz) * fit;
    home.set([x, y, z], i * 3);
    pos.set([x, y, z], i * 3);

    // colour by height, with 4-step "arcade" shading
    const n = normals[a];
    const band = Math.min(7, Math.max(0, Math.floor((y / 3.6 + 0.5) * 8)));
    const shade = Math.ceil((0.45 + 0.55 * Math.max(0, n[0] * light[0] + n[1] * light[1] + n[2] * light[2])) * 4) / 4;
    baseCol.set(palette[band].map(c => c * shade), i * 3);
  }
  col.set(baseCol);
}

// --- per-frame particle update ---
function updateParticles(dt) {
  const k = height / (2 * FOV_TAN);
  const c = Math.cos(angle), s = Math.sin(angle);

  // mouse ray in the model's local space (undo the turntable rotation)
  let ox = 0, oy = 0, oz = 0, dx = 0, dy = 0, dz = 0;
  if (hover) {
    let rx = (mouseX - width / 2) / k, ry = -(mouseY - height / 2) / k, rz = -1;
    const len = Math.hypot(rx, ry, rz);
    rx /= len; ry /= len; rz /= len;
    ox = -CAM_Z * s; oy = 0; oz = CAM_Z * c;
    dx = rx * c - rz * s; dy = ry; dz = rx * s + rz * c;
  }

  const step = Math.floor(time * 10);
  for (let i = 0; i < N; i++) {
    const j = i * 3;
    const px = pos[j], py = pos[j + 1], pz = pos[j + 2];

    // points under the cursor get kicked and start flying for a few seconds
    if (hover && timer[i] <= 0) {
      const wx = px - ox, wy = py - oy, wz = pz - oz;
      const t = wx * dx + wy * dy + wz * dz;
      if (wx * wx + wy * wy + wz * wz - t * t < 0.49) {
        timer[i] = 1.5 + Math.random() * 2.5;
        vel[j] += (Math.random() - 0.5) * 2;
        vel[j + 1] += Math.random() * 2;
        vel[j + 2] += (Math.random() - 0.5) * 2;
      }
    }

    if (timer[i] > 0) {
      // flying: wavy flow field, slight lift, flickering arcade colours
      timer[i] -= dt;
      vel[j]     += Math.sin(py * 3 + time * 2) * 9 * dt;
      vel[j + 1] += Math.sin(pz * 3 + time * 2) * 9 * dt + 1.2 * dt;
      vel[j + 2] += Math.sin(px * 3 + time * 2) * 9 * dt;
      const drag = Math.exp(-1.5 * dt);
      const pc = palette[(i + step) % 8], blink = (i * 7 + step) % 5 === 0 ? 0.25 : 1;
      col[j] = pc[0] * blink; col[j + 1] = pc[1] * blink; col[j + 2] = pc[2] * blink;
      vel[j] *= drag; vel[j + 1] *= drag; vel[j + 2] *= drag;
    } else {
      // resting: spring back home and restore the real colour
      const drag = Math.exp(-4 * dt);
      for (let a = 0; a < 3; a++) {
        vel[j + a] += (home[j + a] - pos[j + a]) * 6 * dt;
        vel[j + a] *= drag;
        col[j + a] = baseCol[j + a];
      }
    }
    for (let a = 0; a < 3; a++) pos[j + a] += vel[j + a] * dt;
  }
}

// --- draw the points as 4px squares with a depth test ---
function renderParticles() {
  const k = height / (2 * FOV_TAN);
  const c = Math.cos(angle), s = Math.sin(angle);
  buf.fill(BG);
  zbuf.fill(Infinity);

  for (let i = 0; i < N; i++) {
    const j = i * 3;
    const x = pos[j], y = pos[j + 1], z = pos[j + 2];
    const wx = x * c + z * s, wz = -x * s + z * c;   // rotate about y
    const d = CAM_Z - wz;                             // distance from camera
    if (d < 0.1) continue;
    const sx = Math.round(width / 2 + wx * k / d), sy = Math.round(height / 2 - y * k / d);
    const color = ((255 << 24) | ((col[j + 2] * 255) << 16) | ((col[j + 1] * 255) << 8) | (col[j] * 255)) >>> 0;
    for (let yy = Math.max(0, sy - 2); yy < Math.min(height, sy + 2); yy++) {
      for (let xx = Math.max(0, sx - 2); xx < Math.min(width, sx + 2); xx++) {
        const p = yy * width + xx;
        if (d < zbuf[p]) { zbuf[p] = d; buf[p] = color; }
      }
    }
  }
  drawingContext.putImageData(img, 0, 0);
}
