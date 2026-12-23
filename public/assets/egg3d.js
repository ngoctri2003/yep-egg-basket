// 3D building blocks: egg (crackable, splits in two), chick, woven basket, and a tiny tween engine.
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Tweens
// ---------------------------------------------------------------------------

const tweens = new Set();

export const ease = {
  linear: (t) => t,
  outCubic: (t) => 1 - (1 - t) ** 3,
  inCubic: (t) => t ** 3,
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
  },
  outBounce: (t) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
};

// Runs onUpdate(easedProgress) for `seconds`; resolves when done.
export function tween(seconds, onUpdate, easing = ease.outCubic) {
  return new Promise((resolve) => {
    if (seconds <= 0) {
      onUpdate(1);
      resolve();
      return;
    }
    tweens.add({ elapsed: 0, seconds, onUpdate, easing, resolve });
  });
}

export function wait(seconds) {
  return tween(seconds, () => {}, ease.linear);
}

export function tickTweens(dt) {
  for (const tw of [...tweens]) {
    tw.elapsed += dt;
    const p = Math.min(1, tw.elapsed / tw.seconds);
    tw.onUpdate(tw.easing(p));
    if (p >= 1) {
      tweens.delete(tw);
      tw.resolve();
    }
  }
}

const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// Egg
// ---------------------------------------------------------------------------

const EGG_SEGMENTS = 40;
const EGG_RADIAL = 56;
const CUT_V = 0.56; // crack line height as a fraction of the egg (0 bottom, 1 top)

function eggProfile() {
  const pts = [];
  for (let i = 0; i <= EGG_SEGMENTS; i++) {
    const theta = (i / EGG_SEGMENTS) * Math.PI;
    const c = Math.cos(theta);
    const y = -c * 1.3;
    const r = Math.sin(theta) * (0.8 + 0.1 * c);
    pts.push(new THREE.Vector2(Math.max(r, 0.0001), y));
  }
  return pts;
}

const EGG_PROFILE = eggProfile();
const EGG_BOTTOM = -1.3;
const EGG_HEIGHT = 2.6;
export const EGG_CUT_Y = EGG_BOTTOM + EGG_HEIGHT * CUT_V;

let sharedEggGeometry = null;
export function eggGeometry() {
  if (!sharedEggGeometry) {
    sharedEggGeometry = new THREE.LatheGeometry(EGG_PROFILE, EGG_RADIAL);
  }
  return sharedEggGeometry;
}

function zigzag(angle) {
  // angle in radians -> offset in egg units, 9 teeth around the egg
  const teeth = 9;
  const phase = (((angle / (Math.PI * 2)) * teeth) % 1 + 1) % 1;
  return (phase < 0.5 ? phase : 1 - phase) * 0.36 - 0.09;
}

// Splits the egg into a bottom and a top half along a zigzag line.
function splitEggGeometry() {
  const whole = new THREE.LatheGeometry(EGG_PROFILE, EGG_RADIAL).toNonIndexed();
  const pos = whole.attributes.position;
  const uv = whole.attributes.uv;
  const nor = whole.attributes.normal;
  const parts = { top: { p: [], u: [], n: [] }, bottom: { p: [], u: [], n: [] } };
  for (let i = 0; i < pos.count; i += 3) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let k = 0; k < 3; k++) {
      cx += pos.getX(i + k);
      cy += pos.getY(i + k);
      cz += pos.getZ(i + k);
    }
    const angle = Math.atan2(cz / 3, cx / 3);
    const target = cy / 3 > EGG_CUT_Y + zigzag(angle) ? parts.top : parts.bottom;
    for (let k = 0; k < 3; k++) {
      target.p.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
      target.u.push(uv.getX(i + k), uv.getY(i + k));
      target.n.push(nor.getX(i + k), nor.getY(i + k), nor.getZ(i + k));
    }
  }
  const build = (part) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(part.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(part.u, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(part.n, 3));
    return g;
  };
  whole.dispose();
  return { top: build(parts.top), bottom: build(parts.bottom) };
}

let sharedHalves = null;
function eggHalves() {
  if (!sharedHalves) {
    sharedHalves = splitEggGeometry();
  }
  return sharedHalves;
}

// Jewel-toned shells (red, blue, purple, yellow, green, orange, pink, teal) so every player gets an egg of their own
// colour and the pile in the basket reads as a mix from the back of the hall. The gold band suits all of them.
export const SHELL_COLORS = ['#e5404f', '#3a78e0', '#8a55d8', '#f6c428', '#34b57a', '#f28a30', '#ec78b2', '#31b5c8'];
export const SHELL_NAMES = ['red', 'blue', 'purple', 'yellow', 'green', 'orange', 'pink', 'teal'];

// Canvas row (0 = top of the egg, 1 = bottom) for a height on the egg. The lathe UVs are uniform in the profile angle.
function shellRow(y) {
  const theta = Math.acos(Math.max(-1, Math.min(1, -y / 1.3)));
  return 1 - theta / Math.PI;
}

// Gold Art-Deco band around the lower third: two fine lines with a row of diamonds between them.
// It stays visible on the bottom shell after the egg opens. Vertical texels are about 1.5x taller than
// horizontal ones at this height, so diamonds are drawn squashed to look square on the egg.
function paintBand(ctx, w, h) {
  const k = w / 1024;
  const yc = shellRow(EGG_BOTTOM + EGG_HEIGHT * 0.3) * h;
  const gold = (y0, y1) => {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, '#b3801f');
    g.addColorStop(0.5, '#f7dc86');
    g.addColorStop(1, '#a8741a');
    return g;
  };
  for (const dy of [-30, 30]) {
    ctx.fillStyle = gold(yc + (dy - 4) * k, yc + (dy + 4) * k);
    ctx.fillRect(0, yc + (dy - 4) * k, w, 8 * k);
  }
  const count = 24;
  const halfW = 16 * k;
  const halfH = halfW / 1.55;
  ctx.fillStyle = gold(yc - halfH, yc + halfH);
  for (let i = 0; i < count; i++) {
    const x = ((i + 0.5) / count) * w;
    ctx.beginPath();
    ctx.moveTo(x, yc - halfH);
    ctx.lineTo(x + halfW, yc);
    ctx.lineTo(x, yc + halfH);
    ctx.lineTo(x - halfW, yc);
    ctx.closePath();
    ctx.fill();
  }
}

function paintShell(ctx, w, h, color, seed) {
  const k = w / 1024;
  let s = seed;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  // Soft vertical shading: a pearly top fading into a warmer, slightly deeper base.
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  shade.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  // Fine grain, then larger brown freckles like a real free-range egg.
  for (let i = 0; i < 500 * k + 150; i++) {
    ctx.fillStyle = `rgba(120, 80, 40, ${0.03 + rand() * 0.05})`;
    ctx.fillRect(rand() * w, rand() * h, Math.max(1, 1.5 * k), Math.max(1, 1.5 * k));
  }
  for (let i = 0; i < 220 * k + 90; i++) {
    ctx.fillStyle = `rgba(150, 100, 60, ${0.08 + rand() * 0.14})`;
    ctx.beginPath();
    ctx.ellipse(rand() * w, rand() * h, (0.7 + rand() * 2.4) * Math.max(k, 0.6), (0.6 + rand() * 1.8) * Math.max(k, 0.6), rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  paintBand(ctx, w, h);
}

const plainMaterials = new Map();
export function plainEggMaterial(index = 0) {
  const key = index % SHELL_COLORS.length;
  if (!plainMaterials.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    paintShell(canvas.getContext('2d'), 256, 128, SHELL_COLORS[key], 1000 + key * 77);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    plainMaterials.set(key, new THREE.MeshPhysicalMaterial({ map, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
  }
  return plainMaterials.get(key);
}

// A crackable egg. Call setCrack(1..3) then breakOpen(); add a chick with putInside().
export class Egg {
  constructor({ colorIndex = 0, seed = 1 } = {}) {
    this.group = new THREE.Group();
    this.inner = new THREE.Group();
    this.group.add(this.inner);
    this.wobble = 0;
    this.shake = 0;
    this.time = Math.random() * 10;
    this.seed = seed;
    this.broken = false;

    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 512;
    this.ctx2d = this.canvas.getContext('2d');
    this.baseColor = SHELL_COLORS[colorIndex % SHELL_COLORS.length];
    paintShell(this.ctx2d, 1024, 512, this.baseColor, seed);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;

    // A light clearcoat gives the shell a porcelain-like sheen under the stage lights.
    this.material = new THREE.MeshPhysicalMaterial({
      map: this.texture,
      roughness: 0.4,
      clearcoat: 0.55,
      clearcoatRoughness: 0.28,
      side: THREE.DoubleSide,
    });
    this.whole = new THREE.Mesh(eggGeometry(), this.material);
    this.inner.add(this.whole);

    const halves = eggHalves();
    this.bottom = new THREE.Mesh(halves.bottom, this.material);
    this.topPivot = new THREE.Group();
    this.topPivot.position.y = EGG_CUT_Y;
    this.top = new THREE.Mesh(halves.top, this.material);
    this.top.position.y = -EGG_CUT_Y;
    this.topPivot.add(this.top);
    this.bottom.visible = false;
    this.topPivot.visible = false;
    this.inner.add(this.bottom, this.topPivot);

    this.crackStage = 0;
  }

  // Draws crack lines on the shell texture. stage: 0 (none) .. 3 (about to break).
  setCrack(stage) {
    if (stage <= this.crackStage) {
      return;
    }
    this.crackStage = stage;
    const ctx = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    // Lathe UVs: u = phi / 2pi with x = sin(phi), z = cos(phi), so atan2(z, x) = pi/2 - phi;
    // v is uniform in the profile angle theta where y = -1.3 cos(theta).
    const lineY = (u) => {
      const angle = Math.PI / 2 - u * Math.PI * 2;
      const y = EGG_CUT_Y + zigzag(angle);
      const theta = Math.acos(Math.max(-1, Math.min(1, -y / 1.3)));
      return (1 - theta / Math.PI) * h;
    };
    ctx.strokeStyle = 'rgba(70, 40, 20, 0.9)';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // The front of the egg (+z, towards the camera) is u = 0; the crack grows from there.
    const halfWidth = [0.09, 0.25, 0.5][Math.min(stage, 3) - 1];
    // Draw each stroke twice, shifted by one texture width, so it wraps across u = 0.
    const strokeWrapped = (points) => {
      for (const shift of [0, w]) {
        ctx.beginPath();
        points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + shift, y) : ctx.lineTo(x + shift, y)));
        ctx.stroke();
      }
    };
    ctx.lineWidth = 3 + stage;
    const main = [];
    for (let u = -halfWidth; u <= halfWidth + 1e-6; u += 0.004) {
      main.push([u * w, lineY(u)]);
    }
    strokeWrapped(main);
    // Branch cracks.
    let s = this.seed * 31 + stage;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    ctx.lineWidth = 2;
    for (let i = 0; i < stage * 5; i++) {
      const u = -halfWidth + rand() * halfWidth * 2;
      let x = u * w;
      let y = lineY(u);
      const branch = [[x, y]];
      const dir = rand() < 0.5 ? -1 : 1;
      for (let k = 0; k < 3; k++) {
        x += (rand() - 0.5) * 30;
        y += dir * (10 + rand() * 22);
        branch.push([x, y]);
      }
      strokeWrapped(branch);
    }
    this.texture.needsUpdate = true;
  }

  // Splits the shell; the top flies off. Returns a promise that resolves when the lid has landed.
  async breakOpen(direction = 1, spread = 1.4) {
    if (this.broken) {
      return;
    }
    this.broken = true;
    this.shake = 0;
    this.whole.visible = false;
    this.bottom.visible = true;
    this.topPivot.visible = true;
    const startY = this.topPivot.position.y;
    await tween(
      0.7,
      (t) => {
        this.topPivot.rotation.z = -direction * t * 1.9;
        this.topPivot.position.x = direction * t * spread;
        this.topPivot.position.y = startY + Math.sin(t * Math.PI) * 1.1 - t * 0.9;
      },
      ease.outCubic,
    );
  }

  // Restores an unbroken, uncracked egg (used when a result is replaced).
  reset() {
    this.broken = false;
    this.crackStage = 0;
    paintShell(this.ctx2d, this.canvas.width, this.canvas.height, this.baseColor, this.seed);
    this.texture.needsUpdate = true;
    this.whole.visible = true;
    this.bottom.visible = false;
    this.topPivot.visible = false;
    this.topPivot.rotation.set(0, 0, 0);
    this.topPivot.position.set(0, EGG_CUT_Y, 0);
  }

  update(dt) {
    this.time += dt;
    const wob = this.wobble * Math.sin(this.time * 3.1) * 0.12;
    const shk = this.shake * Math.sin(this.time * 42) * 0.14;
    this.inner.rotation.z = wob + shk;
    this.inner.rotation.x = this.wobble * Math.cos(this.time * 2.3) * 0.06;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// Chick
// ---------------------------------------------------------------------------

// Shared geometry and materials: every chick reuses them, so a stage full of chicks costs the GPU about the same as one.
// The body is one big soft ellipsoid (head and body merged), the "mochi" proportions that read as cute from far away.
const BODY = { y: 0.82, rx: 0.7, ry: 0.74, rz: 0.67 };
let chickKit = null;

// Point and outward normal on the body surface for a direction (yaw around Y, pitch above the equator).
function chickSurface(yaw, pitch, push = 0) {
  const dx = Math.sin(yaw) * Math.cos(pitch);
  const dy = Math.sin(pitch);
  const dz = Math.cos(yaw) * Math.cos(pitch);
  const normal = new THREE.Vector3(dx / BODY.rx, dy / BODY.ry, dz / BODY.rz).normalize();
  const point = new THREE.Vector3(BODY.rx * dx, BODY.y + BODY.ry * dy, BODY.rz * dz).addScaledVector(normal, push);
  return { point, normal };
}

function getChickKit() {
  if (chickKit) return chickKit;

  // Body with a baked colour gradient: warm yellow on the back, pale cream on the belly.
  const body = new THREE.SphereGeometry(1, 56, 40);
  body.scale(BODY.rx, BODY.ry, BODY.rz);
  body.translate(0, BODY.y, 0);
  const normals = body.attributes.normal;
  const colors = new Float32Array(normals.count * 3);
  const back = new THREE.Color(0xffc21f);
  const belly = new THREE.Color(0xffec8a);
  const mix = new THREE.Color();
  const bellyDir = new THREE.Vector3(0, -0.35, 1).normalize();
  const n = new THREE.Vector3();
  for (let i = 0; i < normals.count; i++) {
    n.fromBufferAttribute(normals, i);
    const w = THREE.MathUtils.smoothstep(n.dot(bellyDir), 0.3, 0.95);
    mix.copy(back).lerp(belly, w * 0.9);
    colors.set([mix.r, mix.g, mix.b], i * 3);
  }
  body.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  // Velvety "down" look: sheen lights the silhouette softly instead of a plastic highlight.
  const fluff = (color, extra = {}) =>
    new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.85,
      sheen: 1,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(0xfff2b0),
      // A faint warm glow keeps the shaded side golden instead of muddy.
      emissive: new THREE.Color(0xffa800),
      emissiveIntensity: 0.14,
      ...extra,
    });

  chickKit = {
    sphere: new THREE.SphereGeometry(1, 24, 18),
    leg: new THREE.CylinderGeometry(0.036, 0.036, 0.16, 10),
    body,
    bodyMat: fluff(0xffffff, { vertexColors: true }),
    downMat: fluff(0xffc62a),
    wingMat: fluff(0xf5b320),
    beakMat: new THREE.MeshStandardMaterial({ color: 0xff9a1a, roughness: 0.45 }),
    beakLowMat: new THREE.MeshStandardMaterial({ color: 0xe8791a, roughness: 0.5 }),
    feetMat: new THREE.MeshStandardMaterial({ color: 0xf58a1f, roughness: 0.55 }),
    eyeMat: new THREE.MeshStandardMaterial({ color: 0x1a0f0c, roughness: 0.1 }),
    shineMat: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    blushMat: new THREE.MeshStandardMaterial({ color: 0xff7d98, roughness: 0.9 }),
  };
  return chickKit;
}

export function createChick() {
  const kit = getChickKit();
  const g = new THREE.Group();
  // The rig carries the idle animation, so callers can keep tweening the outer group's scale and position.
  const rig = new THREE.Group();
  g.add(rig);
  rig.position.y = -0.09;
  const forward = new THREE.Vector3(0, 0, 1);

  const part = (geo, mat, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(sx, sy, sz);
    return m;
  };
  // Stands an object on the body surface, facing outward.
  const onBody = (obj, yaw, pitch, push = 0) => {
    const s = chickSurface(yaw, pitch, push);
    obj.position.copy(s.point);
    obj.quaternion.setFromUnitVectors(forward, s.normal);
    return obj;
  };

  rig.add(new THREE.Mesh(kit.body, kit.bodyMat));

  const tail = part(kit.sphere, kit.downMat, 0.13, 0.09, 0.2);
  tail.position.set(0, 0.6, -0.64);
  tail.rotation.x = 0.5;
  rig.add(tail);

  // Big, wide-set glossy eyes: flattened so they sit on the face like stickers, each with two highlights.
  const eyes = [-1, 1].map((side) => {
    const eye = new THREE.Group();
    eye.add(part(kit.sphere, kit.eyeMat, 0.105, 0.125, 0.06));
    const shine = part(kit.sphere, kit.shineMat, 0.034, 0.034, 0.02);
    shine.position.set(0.035, 0.05, 0.05);
    const glint = part(kit.sphere, kit.shineMat, 0.016, 0.016, 0.01);
    glint.position.set(-0.035, -0.045, 0.05);
    eye.add(shine, glint);
    rig.add(onBody(eye, side * 0.5, 0.12));
    return eye;
  });

  const cheeks = [-1, 1].map((side) => {
    const cheek = part(kit.sphere, kit.blushMat, 0.1, 0.06, 0.03);
    rig.add(onBody(cheek, side * 0.72, -0.1, -0.004));
    return cheek;
  });

  // Small two-part beak; the lower half opens for a little "peep".
  const beak = new THREE.Group();
  beak.position.copy(chickSurface(0, -0.1, 0.01).point);
  beak.position.z -= 0.04;
  const upper = part(kit.sphere, kit.beakMat, 0.105, 0.05, 0.09);
  upper.position.set(0, 0.01, 0.07);
  const lowerPivot = new THREE.Group();
  lowerPivot.position.set(0, -0.005, 0);
  const lower = part(kit.sphere, kit.beakLowMat, 0.075, 0.036, 0.07);
  lower.position.set(0, -0.022, 0.06);
  lowerPivot.add(lower);
  beak.add(upper, lowerPivot);
  rig.add(beak);

  // Stubby wings hinged at the shoulder so they can flutter.
  const wings = [-1, 1].map((side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.6, 1.0, 0.02);
    const wing = part(kit.sphere, kit.wingMat, 0.1, 0.25, 0.21);
    wing.position.set(side * 0.05, -0.2, 0);
    pivot.add(wing);
    pivot.rotation.z = side * 0.1;
    rig.add(pivot);
    return pivot;
  });

  // Three-feather head tuft.
  const tufts = [
    [-0.5, 0.16, -0.05],
    [0, 0.21, 0],
    [0.5, 0.16, 0.05],
  ].map(([angle, length, x]) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 1.5, 0.1);
    const feather = part(kit.sphere, kit.downMat, 0.05, length, 0.045);
    feather.position.y = length * 0.85;
    pivot.add(feather);
    pivot.rotation.set(0.2, 0, angle);
    pivot.userData.base = angle;
    rig.add(pivot);
    return pivot;
  });

  // Short legs with three toes each.
  [-1, 1].forEach((side) => {
    const foot = new THREE.Group();
    foot.position.set(side * 0.2, 0, 0.1);
    const leg = new THREE.Mesh(kit.leg, kit.feetMat);
    leg.position.y = 0.09;
    foot.add(leg);
    [-0.5, 0, 0.5].forEach((angle) => {
      const toe = part(kit.sphere, kit.feetMat, 0.035, 0.022, 0.1);
      toe.position.set(Math.sin(angle) * 0.07, 0.022, Math.cos(angle) * 0.07 + 0.02);
      toe.rotation.y = angle;
      foot.add(toe);
    });
    rig.add(foot);
  });

  g.userData = {
    rig,
    wings,
    eyes,
    cheeks,
    tufts,
    lowerBeak: lowerPivot,
    time: Math.random() * 5,
    blinkIn: 1.5 + Math.random() * 2.5,
    blinking: 0,
  };
  return g;
}

const BLINK_SECONDS = 0.14;
// The chick stands slightly sunk so its feet nestle inside the broken shell instead of hovering over the rim.
const CHICK_SINK = -0.09;

// Idle life: breathing, looking around, a small hop, wing flutter, blinking, a peep and a swaying tuft.
export function updateChick(chick, dt) {
  const d = chick.userData;
  d.time += dt;
  const t = d.time;

  const breathe = Math.sin(t * 2.6) * 0.018;
  d.rig.scale.set(1 - breathe * 0.5, 1 + breathe, 1 - breathe * 0.5);
  d.rig.rotation.y = Math.sin(t * 0.7) * 0.14;
  d.rig.rotation.z = Math.sin(t * 1.9) * 0.035;
  const hop = (t % 2.8) / 0.5;
  d.rig.position.y = CHICK_SINK + (hop < 1 ? Math.sin(hop * Math.PI) * 0.08 : 0);

  const burst = Math.max(0, Math.sin(t * 1.1)) ** 4;
  const flap = 0.1 + (Math.sin(t * 16) * 0.5 + 0.5) * (0.12 + burst * 0.55);
  d.wings.forEach((wing, i) => {
    wing.rotation.z = (i === 0 ? -1 : 1) * flap;
  });

  d.blinkIn -= dt;
  if (d.blinkIn <= 0) {
    d.blinking = BLINK_SECONDS;
    d.blinkIn = 2 + Math.random() * 3;
  }
  let closed = 0;
  if (d.blinking > 0) {
    d.blinking = Math.max(0, d.blinking - dt);
    closed = Math.sin((1 - d.blinking / BLINK_SECONDS) * Math.PI);
  }
  d.eyes.forEach((eye) => {
    eye.scale.y = 1 - 0.9 * closed;
  });

  d.lowerBeak.rotation.x = Math.max(0, Math.sin(t * 3.1)) ** 8 * 0.35;
  d.tufts.forEach((tuft, i) => {
    tuft.rotation.z = tuft.userData.base + Math.sin(t * 3 + i) * 0.08;
  });
}

// ---------------------------------------------------------------------------
// Basket
// ---------------------------------------------------------------------------

function weaveTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#7a4a22';
  ctx.fillRect(0, 0, 512, 256);
  const rows = 8;
  const cols = 24;
  const rh = 256 / rows;
  const cw = 512 / cols;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const over = (r + c) % 2 === 0;
      const grad = ctx.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
      const light = over ? '#d29a5b' : '#b57a3e';
      grad.addColorStop(0, '#8a5628');
      grad.addColorStop(0.5, light);
      grad.addColorStop(1, '#8a5628');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(c * cw + 1, r * rh + 2, cw - 2, rh - 4, 6);
      ctx.fill();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.repeat.set(2, 1);
  return map;
}

export const BASKET = { topRadius: 3, bottomRadius: 2.3, height: 1.8 };

export function createBasket() {
  const g = new THREE.Group();
  const map = weaveTexture();
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(BASKET.topRadius, BASKET.bottomRadius, BASKET.height, 64, 1, true),
    new THREE.MeshStandardMaterial({ map, roughness: 0.9, side: THREE.DoubleSide }),
  );
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(BASKET.bottomRadius, 48),
    new THREE.MeshStandardMaterial({ color: 0x5c3515, roughness: 1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -BASKET.height / 2 + 0.01;
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xa8692f, roughness: 0.7 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(BASKET.topRadius, 0.2, 16, 96), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = BASKET.height / 2;
  const base = new THREE.Mesh(new THREE.TorusGeometry(BASKET.bottomRadius, 0.14, 12, 72), rimMat);
  base.rotation.x = Math.PI / 2;
  base.position.y = -BASKET.height / 2;
  // Straw inside the basket.
  const straw = new THREE.Mesh(
    new THREE.CylinderGeometry(BASKET.topRadius - 0.15, BASKET.bottomRadius, 0.25, 48),
    new THREE.MeshStandardMaterial({ color: 0xe9c46a, roughness: 1 }),
  );
  straw.position.y = 0.2;
  // Gold ribbon around the basket for the gala night.
  const ribbon = new THREE.Mesh(
    new THREE.TorusGeometry((BASKET.topRadius + BASKET.bottomRadius) / 2 + 0.03, 0.07, 10, 96),
    goldMaterial(),
  );
  ribbon.rotation.x = Math.PI / 2;
  g.add(wall, floor, straw, rim, base, ribbon);
  return g;
}

let sharedGold = null;
export function goldMaterial() {
  if (!sharedGold) {
    sharedGold = new THREE.MeshStandardMaterial({ color: 0xd9b25f, metalness: 0.85, roughness: 0.32 });
  }
  return sharedGold;
}

// Round velvet pedestal with a gold edge; its top sits at y = 0.
export function createPedestal(radius = 3.7) {
  const g = new THREE.Group();
  const velvet = new THREE.MeshStandardMaterial({ color: 0x7a1424, roughness: 0.85 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 0.15, 0.5, 72), velvet);
  body.position.y = -0.25;
  const edge = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.07, 10, 120), goldMaterial());
  edge.rotation.x = Math.PI / 2;
  const lower = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.15, 0.06, 10, 120), goldMaterial());
  lower.rotation.x = Math.PI / 2;
  lower.position.y = -0.5;
  g.add(body, edge, lower);
  return g;
}

// Red carpet runner towards the audience, lying at y = 0.
export function createCarpet(width = 3.4, length = 16) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x7e1222, roughness: 1 });
  const carpet = new THREE.Mesh(new THREE.PlaneGeometry(width, length), mat);
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.z = length / 2;
  const g = new THREE.Group();
  g.add(carpet);
  for (const side of [-1, 1]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, length), goldMaterial());
    trim.position.set((side * width) / 2, 0.01, length / 2);
    g.add(trim);
  }
  return g;
}

// Slowly drifting gold dust in front of the stage.
export function createGoldDust(count = 140) {
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 22;
    positions[i * 3 + 1] = Math.random() * 9 - 1;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 8;
    speeds[i] = 0.08 + Math.random() * 0.18;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255, 236, 170, 1)');
  grad.addColorStop(1, 'rgba(255, 236, 170, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const material = new THREE.PointsMaterial({
    size: 0.12,
    map: new THREE.CanvasTexture(canvas),
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.userData.speeds = speeds;
  return points;
}

export function updateGoldDust(points, dt) {
  const pos = points.geometry.attributes.position;
  const speeds = points.userData.speeds;
  for (let i = 0; i < speeds.length; i++) {
    let y = pos.getY(i) + speeds[i] * dt;
    if (y > 8) {
      y = -1;
    }
    pos.setY(i, y);
    pos.setX(i, pos.getX(i) + Math.sin(y * 1.3 + i) * dt * 0.05);
  }
  pos.needsUpdate = true;
}

// Long stage platform for round 3; its top sits at y = 0.
export function createStage(width = 15, depth = 2.6) {
  const g = new THREE.Group();
  const top = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.35, depth),
    new THREE.MeshStandardMaterial({ color: 0x7a1424, roughness: 0.85 }),
  );
  top.position.y = -0.175;
  const lip = new THREE.Mesh(new THREE.BoxGeometry(width, 0.06, 0.06), goldMaterial());
  lip.position.set(0, -0.03, depth / 2);
  g.add(top, lip);
  const bulb = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  const count = 15;
  for (let i = 0; i < count; i++) {
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), bulb);
    light.position.set(-width / 2 + 0.5 + (i * (width - 1)) / (count - 1), -0.2, depth / 2 + 0.04);
    g.add(light);
  }
  return g;
}

// Slots for a heaped pile of eggs (local basket coordinates): a dome of 38 large eggs, sized for
// about 38 check-ins, whose last egg sits alone on top as the peak. Filled bottom layer first and,
// within a layer, front first, so the heap grows as people check in.
export const PILE_EGG_SCALE = 0.75;
export const PILE_TOP = 4.75; // local height of the peak egg's tip
export function basketSlots() {
  const slots = [];
  const layers = [
    { y: 0.85, rings: [0, 1.25, 2.2] },
    { y: 1.65, rings: [0.62, 1.8] },
    { y: 2.42, rings: [0, 1.2] },
    { y: 3.12, rings: [0.62] },
    { y: 3.78, rings: [0] },
  ];
  const spacing = 1.3;
  layers.forEach((layer, li) => {
    for (const r of layer.rings) {
      const count = r === 0 ? 1 : Math.max(3, Math.floor((2 * Math.PI * r) / spacing));
      // Turn each layer half a step so its eggs settle into the gaps of the layer below.
      const offset = (li * Math.PI) / count + (Math.random() - 0.5) * 0.2;
      for (let i = 0; i < count; i++) {
        const a = offset + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.1;
        // Eggs on the outside of the heap lean outwards, like a real pile.
        const lean = (r / 2.2) * 0.5;
        slots.push({
          x: Math.cos(a) * r,
          y: layer.y + (Math.random() - 0.5) * 0.08,
          z: Math.sin(a) * r,
          rx: Math.sin(a) * lean + (Math.random() - 0.5) * 0.35,
          rz: -Math.cos(a) * lean + (Math.random() - 0.5) * 0.35,
          ry: Math.random() * Math.PI,
          s: PILE_EGG_SCALE * (0.95 + Math.random() * 0.1),
        });
      }
    }
  });
  return slots.sort((a, b) => a.y - b.y || b.z - a.z);
}

// Lighter egg mesh for the pile (many copies on screen).
let sharedPileGeometry = null;
export function pileEggGeometry() {
  if (!sharedPileGeometry) {
    sharedPileGeometry = new THREE.LatheGeometry(EGG_PROFILE, 28);
  }
  return sharedPileGeometry;
}

// ---------------------------------------------------------------------------
// Scene helpers
// ---------------------------------------------------------------------------

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  // Without preventDefault a lost WebGL context never comes back and the 3D scene stays blank for good.
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    console.warn('WebGL context lost; waiting for the browser to restore it');
  });
  canvas.addEventListener('webglcontextrestored', () => console.warn('WebGL context restored'));
  return renderer;
}

// Warm stage lighting: soft fill, a key from the front, a red-tinted rim from behind.
export function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xfff1dc, 0x2a1530, 1.0));
  const key = new THREE.DirectionalLight(0xfff0d6, 2.3);
  key.position.set(3, 9, 7);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xff8a8a, 0.9);
  rim.position.set(-6, 4, -5);
  scene.add(rim);
}

// Overhead spotlight that can follow a target object.
export function addSpot(scene) {
  const spot = new THREE.SpotLight(0xfff0cf, 60, 30, Math.PI / 7, 0.55, 1.4);
  spot.position.set(0, 13, 3);
  scene.add(spot);
  scene.add(spot.target);
  return spot;
}

// Keeps the renderer and camera sized to the canvas' CSS box.
export function fitRenderer(renderer, camera) {
  const canvas = renderer.domElement;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}

export { THREE, lerp };
