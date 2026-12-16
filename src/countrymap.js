// A flat map of one country with the lights of the people there.
// Neighbouring countries are drawn dimmed for context. Lights that overlap on
// screen are grouped with a count, like on the globe; zoom in to split them.
import { geoMercator, geoPath } from 'd3-geo';
import { select } from 'd3-selection';
import { zoom as d3zoom, zoomIdentity } from 'd3-zoom';
import { weightOf, scoreOf } from './credibility.js';

const CLUSTER_PX = 22;
const MAX_ZOOM = 80;

export function createCountryMap(canvas, { colorFor, onPick, onGroup, onHover }) {
  const ctx = canvas.getContext('2d');
  let dpr = 1;
  let w = 0;
  let h = 0;
  let country = null;
  let others = []; // { feature, box } for every other country, box in base pixels
  let people = []; // { person, x, y } in base (unzoomed) pixels
  let projection = null;
  let path = null;
  let t = zoomIdentity;
  let clusters = [];
  let hovered = null;

  const zoom = d3zoom()
    .scaleExtent([1, MAX_ZOOM])
    .on('zoom', (e) => {
      t = e.transform;
      // what was under the pointer has moved: drop the hover until it moves again
      if (hovered) {
        hovered = null;
        onHover(null);
      }
      draw();
    });
  const sel = select(canvas).call(zoom).on('dblclick.zoom', null);

  function fit() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    if (!country) return;
    const lng = country.lng;
    const pad = Math.min(w, h) * 0.08 + 12;
    // rotate so countries crossing the date line (Russia, Fiji…) stay in one piece
    projection = geoMercator().rotate([-lng, 0]).fitExtent([[pad, pad], [w - pad, h - pad]], country.feature);
    path = geoPath(projection);
    for (const o of others) o.box = path.bounds(o.feature);
    for (const p of people) [p.x, p.y] = projection([p.person.lng, p.person.lat]);
    zoom.extent([[0, 0], [w, h]]).translateExtent([[-w, -h], [2 * w, 2 * h]]);
    t = zoomIdentity;
    sel.call(zoom.transform, zoomIdentity);
  }

  function visible(box) {
    const [[x0, y0], [x1, y1]] = box;
    const a = t.apply([x0, y0]);
    const b = t.apply([x1, y1]);
    return b[0] >= 0 && a[0] <= w && b[1] >= 0 && a[1] <= h;
  }

  function cluster() {
    // greedy: most credible people first, each claims everyone within CLUSTER_PX
    const pts = people
      .map((p) => ({ ...p, sx: t.applyX(p.x), sy: t.applyY(p.y) }))
      .sort((a, b) => scoreOf(b.person) - scoreOf(a.person));
    const taken = new Set();
    const out = [];
    for (const p of pts) {
      if (taken.has(p)) continue;
      const members = [p];
      taken.add(p);
      for (const q of pts) {
        if (taken.has(q)) continue;
        if (Math.hypot(p.sx - q.sx, p.sy - q.sy) < CLUSTER_PX) {
          members.push(q);
          taken.add(q);
        }
      }
      out.push({ x: p.sx, y: p.sy, lead: p.person, members: members.map((m) => m.person), base: members });
    }
    return out;
  }

  function draw() {
    if (!country || !path) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.scale(t.k, t.k);
    const line = 1 / t.k;
    const p2 = geoPath(projection, ctx);

    // neighbours, dimmed
    ctx.fillStyle = '#0f1b36';
    ctx.strokeStyle = 'rgba(150, 180, 230, 0.22)';
    ctx.lineWidth = line;
    for (const o of others) {
      if (!visible(o.box)) continue;
      ctx.beginPath();
      p2(o.feature);
      ctx.fill();
      ctx.stroke();
    }
    // the country itself
    ctx.beginPath();
    p2(country.feature);
    ctx.fillStyle = '#1a3468';
    ctx.fill();
    ctx.shadowColor = 'rgba(124, 196, 255, 0.8)';
    ctx.shadowBlur = 14;
    ctx.strokeStyle = 'rgba(160, 210, 255, 0.95)';
    ctx.lineWidth = 1.6 * line;
    ctx.stroke();
    ctx.restore();

    // lights, in screen pixels so they keep their size while zooming
    clusters = cluster();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    for (const c of clusters) {
      const weight = Math.max(...c.members.map(weightOf));
      const r = 7 + 9 * weight + (c.members.length > 1 ? Math.min(8, 2 * Math.log2(c.members.length)) : 0);
      const color = colorFor(c.lead);
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r * 2.4);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.18, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r * 2.4, 0, Math.PI * 2);
      ctx.fill();
      if (hovered === c) {
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    // counts on groups, names on the most credible single lights
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const placed = [];
    const free = (x, y, bw, bh) => !placed.some((r) => x < r.x + r.w && x + bw > r.x && y < r.y + r.h && y + bh > r.y);
    for (const c of clusters) {
      if (c.members.length < 2) continue;
      const text = String(c.members.length);
      const bw = Math.max(20, ctx.measureText(text).width + 10);
      const x = c.x - bw / 2 - 10;
      const y = c.y - 24;
      ctx.fillStyle = 'rgba(8, 12, 26, 0.85)';
      ctx.strokeStyle = 'rgba(160, 190, 255, 0.4)';
      ctx.lineWidth = 1;
      roundRect(ctx, x, y, bw, 18, 9);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.fillText(text, x + bw / 2, y + 9.5);
      placed.push({ x, y, w: bw, h: 18 });
    }
    ctx.textAlign = 'left';
    ctx.font = '500 12px Inter, system-ui, sans-serif';
    let named = 0;
    for (const c of clusters) {
      if (c.members.length > 1 || named >= 25) continue;
      const text = c.lead.name;
      const bw = ctx.measureText(text).width + 14;
      const x = c.x + 12;
      const y = c.y - 9;
      if (x + bw > w || !free(x, y, bw, 18)) continue;
      ctx.fillStyle = 'rgba(8, 12, 26, 0.7)';
      roundRect(ctx, x, y, bw, 18, 6);
      ctx.fill();
      ctx.fillStyle = '#e8eefc';
      ctx.fillText(text, x + 7, y + 9.5);
      placed.push({ x, y, w: bw, h: 18 });
      named++;
    }
  }

  function roundRect(c, x, y, rw, rh, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + rw, y, x + rw, y + rh, r);
    c.arcTo(x + rw, y + rh, x, y + rh, r);
    c.arcTo(x, y + rh, x, y, r);
    c.arcTo(x, y, x + rw, y, r);
    c.closePath();
  }

  function hit(e) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best = null;
    let bestD = 20;
    for (const c of clusters) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestD) {
        best = c;
        bestD = d;
      }
    }
    return best;
  }

  // zoom to a group if zooming can split it, otherwise list it
  function openCluster(c) {
    if (c.members.length === 1) return onPick(c.lead);
    const xs = c.base.map((m) => m.x);
    const ys = c.base.map((m) => m.y);
    const spread = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (spread * MAX_ZOOM < CLUSTER_PX * 1.5) return onGroup(c.members);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    const k = Math.min(MAX_ZOOM, Math.max(t.k * 2, (Math.min(w, h) * 0.5) / Math.max(spread, 1)));
    sel.transition().duration(600).call(zoom.transform, zoomIdentity.translate(w / 2, h / 2).scale(k).translate(-cx, -cy));
  }

  canvas.addEventListener('click', (e) => {
    const c = hit(e);
    if (c) openCluster(c);
  });
  canvas.addEventListener('pointermove', (e) => {
    const c = hit(e);
    canvas.style.cursor = c ? 'pointer' : '';
    if (c !== hovered) {
      hovered = c;
      draw();
    }
    onHover(c ? c.lead : null, e, c ? c.members.length : 0);
  });
  canvas.addEventListener('pointerleave', () => {
    hovered = null;
    onHover(null);
    draw();
  });
  window.addEventListener('resize', () => {
    if (country) {
      fit();
      draw();
    }
  });

  return {
    show(target, all, list) {
      country = target;
      others = all.filter((c) => c !== target).map((c) => ({ feature: c.feature, box: null }));
      people = list.map((person) => ({ person, x: 0, y: 0 }));
      fit();
      draw();
    },
    update(list) {
      if (!country) return;
      people = list.map((person) => ({ person, x: 0, y: 0 }));
      for (const p of people) [p.x, p.y] = projection([p.person.lng, p.person.lat]);
      draw();
    },
    zoomBy(f) {
      sel.transition().duration(300).call(zoom.scaleBy, f);
    },
    hide() {
      country = null;
      hovered = null;
    },
  };
}
