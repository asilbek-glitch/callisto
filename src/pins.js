// All project pins, drawn in a few batched draw calls so the globe stays smooth
// with thousands of projects. Pins that would overlap on screen are grouped:
// the most credible one stays visible and shows how many others are with it.
import * as THREE from 'three';
import { weightOf, tierOf, scoreOf } from './credibility.js';

const R = 1;
export const CLUSTER_PX = 26; // pins closer than this on screen are grouped
const TOP_LABELS = 12;

const pointVertex = /* glsl */ `
  attribute vec3 color;
  attribute float weight;
  attribute float phase;
  attribute float born;
  attribute float hover;
  attribute float hidden;
  attribute float count;
  uniform float time;
  uniform float zoom;
  uniform float projScale;
  uniform float maxPx;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vCore;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float birth = clamp((time - born) / 0.9, 0.0, 1.0);
    float pop = birth < 1.0 ? 1.0 + 2.5 * sin(3.14159 * birth) : 1.0;
    float pulse = 1.0 + 0.25 * sin(time * 2.2 + phase);
    float grow = 1.0 + 0.18 * log2(max(count, 1.0)); // groups look a little bigger
    float halo = 0.11 * zoom * (0.5 + 1.3 * weight) * pulse * pop * (1.0 + hover * 0.6) * grow;
    float core = 0.032 * zoom * (0.65 + 0.9 * weight) * (1.0 + hover * 0.5) * grow;
    float px = halo * projScale / -mv.z;
    float capped = min(px, maxPx * (0.55 + 0.45 * weight) * (1.0 + hover * 0.3));
    gl_PointSize = hidden > 0.5 ? 0.0 : capped;
    vCore = clamp(core / halo * (px / capped), 0.08, 0.6);
    vColor = color;
    vAlpha = 0.4 + 0.6 * weight + 0.3 * hover;
    gl_Position = projectionMatrix * mv;
  }
`;

const pointFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vCore;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float halo = pow(1.0 - d, 2.4);
    float core = 1.0 - smoothstep(vCore * 0.35, vCore, d);
    vec3 c = vColor * halo * vAlpha + mix(vColor, vec3(1.0), 0.6) * core;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

export function createPinLayer({ scene, camera, renderer, container, ringTex, latLngToVec, colorFor }) {
  let capacity = 0;
  const pins = []; // index in this array = slot in the GPU buffers
  const byId = new Map();
  const up = new THREE.Vector3(0, 1, 0);
  const tmp = new THREE.Vector3();
  const mat4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const black = new THREE.Color(0, 0, 0);
  const t0 = performance.now();
  const now = () => (performance.now() - t0) / 1000;

  // ---- glowing points ----
  const geom = new THREE.BufferGeometry();
  const pointMat = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, zoom: { value: 1 }, projScale: { value: 1 }, maxPx: { value: 90 } },
    vertexShader: pointVertex,
    fragmentShader: pointFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geom, pointMat);
  points.frustumCulled = false;
  scene.add(points);

  // ---- light beams and landmark rings ----
  const beamGeo = new THREE.CylinderGeometry(0.0016, 0.004, 0.09, 8, 1, true);
  beamGeo.translate(0, 0.045, 0);
  const beamMat = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const crownMat = new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  let beams = null;
  let crowns = null;

  const attrs = {};
  function grow(min) {
    let cap = Math.max(256, capacity);
    while (cap < min) cap *= 2;
    if (cap === capacity) return;
    capacity = cap;
    const add = (name, size) => {
      attrs[name] = new THREE.BufferAttribute(new Float32Array(cap * size), size);
      attrs[name].setUsage(THREE.DynamicDrawUsage);
      geom.setAttribute(name, attrs[name]);
    };
    add('position', 3);
    add('color', 3);
    add('weight', 1);
    add('phase', 1);
    add('born', 1);
    add('hover', 1);
    add('hidden', 1);
    add('count', 1);
    if (beams) scene.remove(beams, crowns);
    beams = new THREE.InstancedMesh(beamGeo, beamMat, cap);
    crowns = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), crownMat, cap);
    for (const m of [beams, crowns]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, black); // creates the colour buffer
      scene.add(m);
    }
    pins.forEach((p, i) => writeSlot(p, i));
  }

  function writeSlot(pin, i) {
    pin.index = i;
    attrs.position.setXYZ(i, pin.anchor.x, pin.anchor.y, pin.anchor.z);
    attrs.color.setXYZ(i, pin.color.r, pin.color.g, pin.color.b);
    attrs.weight.setX(i, pin.weight);
    attrs.phase.setX(i, pin.phase);
    attrs.born.setX(i, pin.born);
    attrs.hover.setX(i, pin.hover);
    attrs.hidden.setX(i, 0);
    attrs.count.setX(i, 1);
    beams.setColorAt(i, pin.color.clone().multiplyScalar(0.3 + 0.5 * pin.weight));
    for (const a of Object.values(attrs)) a.needsUpdate = true;
    beams.instanceColor.needsUpdate = true;
  }

  function refresh(pin) {
    pin.weight = weightOf(pin.project);
    pin.score = scoreOf(pin.project);
    pin.tier = tierOf(pin.project).id;
    if (pin.label) pin.label.textContent = pin.project.name;
    if (pin.label) pin.label.classList.toggle('landmark', pin.tier === 'landmark');
    writeSlot(pin, pin.index);
    dirty = true;
  }

  grow(1); // allocate buffers up front so an empty planet renders too

  // ---- name tags and group counts (HTML on top of the canvas) ----
  const layer = document.createElement('div');
  layer.className = 'pin-labels';
  document.body.appendChild(layer);
  let ranked = []; // pins, most credible first
  let dirty = false; // re-sort on the next frame, not on every add
  let labelled = new Set();
  function reorder() {
    ranked = [...pins].sort((a, b) => b.score - a.score);
    labelled = new Set(ranked.filter((p) => p.tier === 'notable' || p.tier === 'landmark').slice(0, TOP_LABELS));
    for (const p of pins) {
      if (labelled.has(p) && !p.label) {
        p.label = document.createElement('div');
        p.label.className = 'pin-label';
        p.label.textContent = p.project.name;
        p.label.classList.toggle('landmark', p.tier === 'landmark');
        layer.appendChild(p.label);
      } else if (!labelled.has(p) && p.label) {
        p.label.remove();
        p.label = null;
      }
    }
  }
  const badgePool = [];
  function badge(i) {
    if (!badgePool[i]) {
      const el = document.createElement('div');
      el.className = 'pin-count';
      layer.appendChild(el);
      badgePool[i] = el;
    }
    return badgePool[i];
  }

  // ---- public: add / update / remove ----
  function add(project) {
    grow(pins.length + 1);
    const pin = {
      project,
      id: project.id,
      color: new THREE.Color(colorFor(project)),
      anchor: latLngToVec(project.lat, project.lng, R * 1.012),
      base: latLngToVec(project.lat, project.lng, R),
      phase: Math.random() * Math.PI * 2,
      born: now(),
      hover: 0,
      members: null,
    };
    pin.quat = new THREE.Quaternion().setFromUnitVectors(up, pin.base.clone().normalize());
    pin.crownQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pin.base, new THREE.Vector3(0, 0, 0), up));
    pins.push(pin);
    byId.set(project.id, pin);
    pin.index = pins.length - 1;
    refresh(pin);
    return pin;
  }

  function update(project) {
    const pin = byId.get(project.id);
    if (!pin) return;
    pin.project = project;
    refresh(pin);
  }

  function remove(id) {
    const pin = byId.get(id);
    if (!pin) return;
    const last = pins.pop();
    if (last !== pin) {
      pins[pin.index] = last;
      writeSlot(last, pin.index);
    }
    pin.label?.remove();
    byId.delete(id);
    dirty = true;
  }

  // ---- grouping: done in screen space so it adapts to zoom ----
  let leaders = []; // visible pins, each with .members (array of pins, itself first)
  const visibleNow = new Set();

  function cluster() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    const camDir = tmp.copy(camera.position).normalize().clone();
    const horizon = R / camera.position.length() + 0.04; // pins past this are behind the planet
    const cell = CLUSTER_PX;
    const grid = new Map();
    leaders = [];
    visibleNow.clear();
    for (const p of pins) p.members = null;
    for (const p of ranked) {
      const facing = p.base.x * camDir.x + p.base.y * camDir.y + p.base.z * camDir.z;
      if (facing < horizon) continue;
      tmp.copy(p.anchor).project(camera);
      const x = (tmp.x * 0.5 + 0.5) * w;
      const y = (-tmp.y * 0.5 + 0.5) * h;
      p.sx = x;
      p.sy = y;
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      let owner = null;
      for (let dx = -1; dx <= 1 && !owner; dx++)
        for (let dy = -1; dy <= 1 && !owner; dy++)
          for (const l of grid.get(`${gx + dx},${gy + dy}`) || [])
            if (Math.hypot(l.sx - x, l.sy - y) < cell) {
              owner = l;
              break;
            }
      if (owner) {
        owner.members.push(p);
      } else {
        p.members = [p];
        leaders.push(p);
        const key = `${gx},${gy}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(p);
        visibleNow.add(p);
      }
    }
    for (const p of pins) {
      attrs.hidden.setX(p.index, visibleNow.has(p) ? 0 : 1);
      attrs.count.setX(p.index, p.members ? p.members.length : 1);
    }
    attrs.hidden.needsUpdate = true;
    attrs.count.needsUpdate = true;
  }

  // ---- per frame ----
  let frame = 0;
  let lastCam = new THREE.Vector3();
  function tick({ zoom, hovered, selected }) {
    const t = now();
    pointMat.uniforms.time.value = t;
    pointMat.uniforms.zoom.value = zoom;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    pointMat.uniforms.projScale.value = size.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    pointMat.uniforms.maxPx.value = 90 * renderer.getPixelRatio();

    // re-group when the camera moved or pins changed, and every half second in any case
    frame++;
    const wasDirty = dirty;
    if (dirty) {
      reorder();
      dirty = false;
    }
    if (wasDirty || !lastCam.equals(camera.position) || frame % 30 === 0) {
      lastCam.copy(camera.position);
      cluster();
    }

    let crownCount = 0;
    let hoverChanged = false;
    for (const p of pins) {
      const target = p === hovered || p === selected ? 1 : 0;
      if (Math.abs(target - p.hover) > 0.001) {
        p.hover += (target - p.hover) * 0.15;
        attrs.hover.setX(p.index, p.hover);
        hoverChanged = true;
      }
      const shown = visibleNow.has(p);
      const pulse = 1 + 0.25 * Math.sin(t * 2.2 + p.phase);
      const w = p.weight;
      if (shown) scl.set(1 + w, zoom * (0.4 + 2.2 * w) * (0.7 + 0.3 * pulse) * (1 + p.hover), 1 + w);
      else scl.set(0, 0, 0);
      mat4.compose(p.base, p.quat, scl);
      beams.setMatrixAt(p.index, mat4);

      if (shown && p.tier === 'landmark') {
        const s = 0.07 * zoom * (1 + 0.08 * Math.sin(t * 1.5 + p.phase));
        mat4.compose(tmp.copy(p.base).multiplyScalar(1.003), p.crownQuat, scl.set(s, s, s));
        crowns.setMatrixAt(crownCount, mat4);
        crowns.setColorAt(crownCount, new THREE.Color('#ffd36b').multiplyScalar(0.55 + 0.25 * Math.sin(t * 1.5 + p.phase)));
        crownCount++;
      }
    }
    if (hoverChanged) attrs.hover.needsUpdate = true;
    beams.count = pins.length;
    beams.instanceMatrix.needsUpdate = true;
    crowns.count = crownCount;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    geom.setDrawRange(0, pins.length);

    // name tags for the top projects; count bubbles on groups
    let b = 0;
    for (const p of leaders) {
      if (p.members.length > 1) {
        const el = badge(b++);
        el.textContent = p.members.length > 99 ? '99+' : String(p.members.length);
        el.style.display = '';
        el.style.transform = `translate(${p.sx.toFixed(1)}px, ${p.sy.toFixed(1)}px)`;
      }
    }
    for (let i = b; i < badgePool.length; i++) badgePool[i].style.display = 'none';
    const taken = [];
    for (const p of ranked) {
      if (!p.label) continue;
      let show = visibleNow.has(p);
      if (show) {
        const box = { l: p.sx + 10, r: p.sx + 10 + (p.labelW || 90), t: p.sy - 36, b: p.sy - 14 };
        show = !taken.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t);
        if (show) taken.push(box);
      }
      p.label.style.display = show ? '' : 'none';
      if (show) {
        p.label.style.transform = `translate(${p.sx.toFixed(1)}px, ${p.sy.toFixed(1)}px)`;
        if (!p.labelW) p.labelW = p.label.offsetWidth;
      }
    }
  }

  // ---- picking: nearest visible pin (or group) under the pointer ----
  function pick(x, y) {
    let best = null;
    let bestD = Infinity;
    for (const p of leaders) {
      const d = Math.hypot(p.sx - x, p.sy - y);
      const reach = Math.max(14, 10 + 14 * p.weight);
      if (d < reach && d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  return { add, update, remove, tick, pick, get: (id) => byId.get(id), size: () => pins.length };
}
