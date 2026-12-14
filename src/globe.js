import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createPinLayer, CLUSTER_PX } from './pins.js';

export const R = 1; // globe radius in scene units
const DEG = Math.PI / 180;

export function latLngToVec(lat, lng, r = R) {
  const phi = (90 - lat) * DEG;
  const theta = (lng + 180) * DEG;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

export function vecToLatLng(v) {
  const n = v.clone().normalize();
  const lat = 90 - Math.acos(THREE.MathUtils.clamp(n.y, -1, 1)) / DEG;
  let lng = Math.atan2(n.z, -n.x) / DEG - 180;
  if (lng < -180) lng += 360;
  return { lat, lng };
}

// Where the sun is overhead right now (good to within ~1°).
function subsolarPoint(date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = (date - start) / 86400000;
  const lat = 23.44 * Math.sin(((2 * Math.PI) / 365) * (day - 81));
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const lng = -15 * (utcHours - 12);
  return { lat, lng };
}

const LANG_COLORS = {
  JavaScript: '#f7df1e', TypeScript: '#4aa8ff', Python: '#6fb3ff', Rust: '#ff8a4c', Go: '#4fe0ff',
  C: '#c9d4ff', 'C++': '#ff6fa8', Java: '#ffb347', Ruby: '#ff5a5a', Kotlin: '#b88cff', Swift: '#ff8c5a',
  Scala: '#ff5f6d', Elixir: '#c792ff', Erlang: '#ff6b9d', OCaml: '#ffa94d', PHP: '#9fa8ff', Dart: '#4ad6c6',
};

export function colorFor(project) {
  if (LANG_COLORS[project.language]) return LANG_COLORS[project.language];
  let h = 0;
  for (const ch of project.repo || project.name || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360}, 90%, 68%)`;
}

function ringTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.strokeStyle = 'white';
  g.lineWidth = 5;
  g.beginPath();
  g.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2);
  g.stroke();
  return new THREE.CanvasTexture(c);
}

const earthVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const earthFragment = /* glsl */ `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform sampler2D waterMap;
  uniform sampler2D politicalMap;
  uniform sampler2D linesMap;
  uniform float political; // 0 = satellite, 1 = coloured countries
  uniform float lines;     // 0..1 strength of borders and coasts
  uniform vec3 sunDir;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndl = dot(n, sunDir);
    float dayMix = smoothstep(-0.18, 0.22, ndl);

    vec3 day = texture2D(dayMap, vUv).rgb;
    vec3 night = texture2D(nightMap, vUv).rgb;
    float water = texture2D(waterMap, vUv).r;

    vec3 dayLit = day * (0.25 + 1.05 * max(ndl, 0.0));
    vec3 nightLit = night * vec3(1.35, 1.15, 0.85) + day * 0.07;
    vec3 color = mix(nightLit, dayLit, dayMix);

    // political map: evenly lit so every country reads clearly, day or night
    vec3 pol = texture2D(politicalMap, vUv).rgb;
    vec3 polLit = pol * (0.85 + 0.25 * max(ndl, 0.0));
    color = mix(color, polLit, political);
    water *= 1.0 - political;

    // sun glint on oceans
    vec3 refl = reflect(-sunDir, n);
    float spec = pow(max(dot(refl, viewDir), 0.0), 28.0) * water * dayMix;
    color += vec3(1.0, 0.92, 0.8) * spec * 0.55;

    // blue haze toward the edge on the day side
    float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
    color += vec3(0.25, 0.5, 1.0) * fres * (0.12 + 0.3 * dayMix);

    vec4 ln = texture2D(linesMap, vUv);
    color = mix(color, ln.rgb, ln.a * lines);

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const atmoVertex = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const atmoFragment = /* glsl */ `
  uniform vec3 sunDir;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    // back faces: strongest right at the planet's edge, fading outward
    float d = -dot(normalize(vNormal), viewDir);
    float rim = pow(smoothstep(0.0, 0.55, d), 2.2);
    float lit = 0.3 + 0.7 * smoothstep(-0.4, 0.5, dot(normalize(vNormal), sunDir));
    gl_FragColor = vec4(vec3(0.3, 0.6, 1.0) * rim * lit * 1.1, 1.0);
  }
`;

export function createGlobe(container, { onReady } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, container.clientWidth / container.clientHeight, 0.01, 100);
  camera.position.copy(latLngToVec(25, 10, 3.4));

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 1.2;
  controls.maxDistance = 6;
  controls.rotateSpeed = 0.45;
  controls.zoomSpeed = 0.6;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.35;

  const manager = new THREE.LoadingManager();
  manager.onLoad = () => onReady && onReady();
  const loader = new THREE.TextureLoader(manager);
  const tex = (path, srgb = true) => {
    const t = loader.load(path);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  };

  const base = import.meta.env.BASE_URL + 'textures/';
  const sun = subsolarPoint();
  const sunDir = latLngToVec(sun.lat, sun.lng).normalize();

  // stars
  const stars = new THREE.Mesh(
    new THREE.SphereGeometry(40, 48, 48),
    new THREE.MeshBasicMaterial({ map: tex(base + 'night-sky.jpg'), side: THREE.BackSide, color: 0x8a93b8 })
  );
  scene.add(stars);

  const blankTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  blankTex.needsUpdate = true;

  // earth
  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(R, 128, 128),
    new THREE.ShaderMaterial({
      uniforms: {
        dayMap: { value: tex(base + 'earth-blue-marble.jpg') },
        nightMap: { value: tex(base + 'earth-night.jpg') },
        waterMap: { value: tex(base + 'earth-water.png', false) },
        politicalMap: { value: blankTex },
        linesMap: { value: blankTex },
        political: { value: 0 },
        lines: { value: 0 },
        sunDir: { value: sunDir },
      },
      vertexShader: earthVertex,
      fragmentShader: earthFragment,
    })
  );
  scene.add(earth);

  // clouds (lit by the same sun)
  const sunLight = new THREE.DirectionalLight(0xffffff, 2.2);
  sunLight.position.copy(sunDir).multiplyScalar(10);
  scene.add(sunLight, new THREE.AmbientLight(0x334466, 0.25));
  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(R * 1.007, 96, 96),
    new THREE.MeshLambertMaterial({ color: 0xffffff, alphaMap: tex(base + 'clouds.jpg', false), transparent: true, opacity: 0.55, depthWrite: false })
  );
  scene.add(clouds);

  // atmosphere halo
  const atmo = new THREE.Mesh(
    new THREE.SphereGeometry(R * 1.16, 96, 96),
    new THREE.ShaderMaterial({
      uniforms: { sunDir: { value: sunDir } },
      vertexShader: atmoVertex,
      fragmentShader: atmoFragment,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  );
  scene.add(atmo);

  // ---------- project pins ----------
  const ringTex = ringTexture();
  const layer = createPinLayer({ scene, camera, renderer, container, ringTex, latLngToVec, colorFor });
  const tmp = new THREE.Vector3();

  // ---------- country names ----------
  const countryLayer = document.createElement('div');
  countryLayer.className = 'country-labels';
  document.body.appendChild(countryLayer);
  let countryLabels = []; // { el, anchor, rank }
  let showCountryNames = false;

  function setCountries(byArea) {
    countryLayer.innerHTML = '';
    countryLabels = byArea.map((c, rank) => {
      const el = document.createElement('div');
      el.className = 'country-label';
      el.textContent = c.label;
      el.style.display = 'none';
      countryLayer.appendChild(el);
      return { el, anchor: latLngToVec(c.lat, c.lng, R), rank, w: 0, h: 0 };
    });
  }

  function drawCountryLabels() {
    const camDist = camera.position.length();
    // far away: only the ~25 biggest countries; zoomed in close: all of them
    const limit = showCountryNames ? Math.round(THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(camDist, 1.4, 3.6), 1.4, 3.6, 241, 25)) : 0;
    const camDir = camera.position.clone().normalize();
    const placed = [];
    for (const lb of countryLabels) {
      let show = lb.rank < limit && lb.anchor.clone().normalize().dot(camDir) > 0.35;
      let x = 0, y = 0;
      if (show) {
        tmp.copy(lb.anchor).project(camera);
        x = (tmp.x * 0.5 + 0.5) * container.clientWidth;
        y = (-tmp.y * 0.5 + 0.5) * container.clientHeight;
        if (!lb.w) {
          // measure once, off screen, then leave it hidden until placed below
          lb.el.style.transform = 'translate(-9999px, -9999px)';
          lb.el.style.display = '';
          lb.w = lb.el.offsetWidth;
          lb.h = lb.el.offsetHeight;
          lb.el.style.display = 'none';
          lb.vis = false;
        }
        // skip names that would overlap a bigger country's name
        const box = { l: x - lb.w / 2, r: x + lb.w / 2, t: y - lb.h / 2, b: y + lb.h / 2 };
        const clear = box.t > 72 && box.b < container.clientHeight - 48; // keep clear of the top bar and stats
        show = clear && !placed.some((p) => box.l < p.r && box.r > p.l && box.t < p.b && box.b > p.t);
        if (show) placed.push(box);
      }
      if (lb.vis !== show) {
        lb.el.style.display = show ? '' : 'none';
        lb.vis = show;
      }
      if (show) lb.el.style.transform = `translate(${(x - lb.w / 2).toFixed(1)}px, ${(y - lb.h / 2).toFixed(1)}px)`;
    }
  }

  // selection ring
  const ring = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  ring.visible = false;
  scene.add(ring);
  let selected = null;

  function select(id) {
    selected = id ? layer.get(id) || null : null;
    ring.visible = !!selected;
    if (selected) {
      const { lat, lng } = selected.project;
      ring.position.copy(latLngToVec(lat, lng, R * 1.004));
      ring.lookAt(latLngToVec(lat, lng, R * 2));
      ring.material.color.set(colorFor(selected.project));
    }
  }

  // ---------- camera fly-to ----------
  let flight = null;
  function flyTo(lat, lng, distance = 2.4) {
    const fromDir = camera.position.clone().normalize();
    const toDir = latLngToVec(lat, lng).normalize();
    flight = { fromDir, toDir, fromDist: camera.position.length(), toDist: distance, t0: performance.now(), dur: 1400 };
    controls.autoRotate = false;
    hovered = null;
    listeners.hover(null); // the pointer no longer points at what it hovered
  }

  // ---------- pointer picking ----------
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();
  let hovered = null;
  const listeners = { hover: () => {}, click: () => {}, globeClick: null };
  let downAt = null;

  function updateMouse(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
  }

  function pointerXY(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  renderer.domElement.addEventListener('pointermove', (e) => {
    const pin = listeners.globeClick ? null : layer.pick(...pointerXY(e));
    if (pin !== hovered) {
      hovered = pin;
      renderer.domElement.style.cursor = listeners.globeClick ? 'crosshair' : pin ? 'pointer' : 'grab';
    }
    listeners.hover(pin ? pin.project : null, e, pin ? pin.members.length : 0);
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    hovered = null;
    listeners.hover(null);
  });
  renderer.domElement.addEventListener('pointerdown', (e) => {
    downAt = { x: e.clientX, y: e.clientY };
    controls.autoRotate = false;
    flight = null;
  });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return; // it was a drag
    if (listeners.globeClick) {
      updateMouse(e);
      const hit = raycaster.intersectObject(earth)[0];
      if (hit) listeners.globeClick(vecToLatLng(hit.point));
      return;
    }
    const pin = layer.pick(...pointerXY(e));
    if (!pin) return listeners.click(null);
    if (pin.members.length === 1) return listeners.click(pin.project);

    // a group: zoom in only if that can actually separate the pins, otherwise list them
    const dirs = pin.members.map((m) => m.base.clone().normalize());
    const c = dirs.reduce((a, d) => a.add(d), new THREE.Vector3()).normalize();
    const spread = Math.max(...dirs.map((d) => d.angleTo(c))) * 2; // width of the group, in radians
    const dist = camera.position.length();
    const pxPerUnit = container.clientHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const widestAtMaxZoom = (spread * pxPerUnit) / (controls.minDistance - R); // pixels, fully zoomed in
    const canSplit = widestAtMaxZoom > 4 * CLUSTER_PX && dist > controls.minDistance + 0.05;
    if (canSplit) {
      const { lat, lng } = vecToLatLng(c);
      // zoom until the group fills about a third of the screen, so its pins separate
      const want = R + (spread * pxPerUnit) / (0.33 * container.clientHeight);
      flyTo(lat, lng, THREE.MathUtils.clamp(want, controls.minDistance, R + (dist - R) * 0.7));
    } else {
      listeners.click(null, pin.members.map((m) => m.project));
    }
  });
  renderer.domElement.style.cursor = 'grab';

  function onResize() {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
  }
  window.addEventListener('resize', onResize);

  // ---------- loop ----------
  let styleTarget = { political: 0, lines: 0, clouds: 0.55 };
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = clock.getDelta();
    const now = performance.now();
    const t = now / 1000;

    if (flight) {
      const k = Math.min(1, (now - flight.t0) / flight.dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const dir = flight.fromDir.clone().lerp(flight.toDir, e).normalize();
      const arc = Math.sin(Math.PI * e) * 0.5 * flight.fromDir.angleTo(flight.toDir);
      camera.position.copy(dir.multiplyScalar(THREE.MathUtils.lerp(flight.fromDist, flight.toDist, e) + arc));
      if (k >= 1) flight = null;
    }
    controls.update();
    clouds.rotation.y += dt * 0.004;
    {
      const u = earth.material.uniforms;
      const k = Math.min(1, dt * 5);
      u.political.value += (styleTarget.political - u.political.value) * k;
      u.lines.value += (styleTarget.lines - u.lines.value) * k;
      clouds.material.opacity += (styleTarget.clouds - clouds.material.opacity) * k;
      clouds.visible = clouds.material.opacity > 0.01;
    }

    // scale pins with zoom so they stay a similar size on screen
    const zoom = THREE.MathUtils.clamp((camera.position.length() - R) / 2.4, 0.05, 1.2);
    layer.tick({ zoom, hovered, selected });
    if (ring.visible) {
      const k = (t * 0.8) % 1;
      ring.scale.setScalar((0.02 + k * 0.12) * zoom * 1.5);
      ring.material.opacity = 1 - k;
    }

    drawCountryLabels();
    renderer.render(scene, camera);
  });

  return {
    addPin: (p) => layer.add(p),
    updatePin: (p) => layer.update(p),
    removePin: (id) => {
      if (selected && selected.id === id) select(null);
      layer.remove(id);
    },
    select,
    flyTo,
    onHover: (fn) => (listeners.hover = fn),
    onClick: (fn) => (listeners.click = fn),
    setGlobeClick: (fn) => {
      listeners.globeClick = fn;
      renderer.domElement.style.cursor = fn ? 'crosshair' : 'grab';
    },
    setAutoRotate: (on) => (controls.autoRotate = on),

    // style: 'realistic' | 'borders' | 'political'
    setMapLayers({ political, lines, byArea }) {
      const make = (cnv) => {
        const t = new THREE.CanvasTexture(cnv);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        return t;
      };
      earth.material.uniforms.politicalMap.value = make(political);
      earth.material.uniforms.linesMap.value = make(lines);
      setCountries(byArea);
    },
    setMapStyle(style, names) {
      styleTarget = { political: style === 'political' ? 1 : 0, lines: style === 'realistic' ? 0 : 1, clouds: style === 'political' ? 0 : style === 'borders' ? 0.25 : 0.55 };
      showCountryNames = names && style !== 'realistic';
      for (const lb of countryLabels) {
        lb.el.style.display = 'none';
        lb.vis = false;
      }
    },
  };
}
