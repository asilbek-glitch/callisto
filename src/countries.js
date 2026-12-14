// Country shapes, colours, names and "which country is this point in".
// Data: Natural Earth 1:50m via world-atlas (public domain).
import { feature, mesh, neighbors } from 'topojson-client';
import { geoEquirectangular, geoPath, geoCentroid, geoArea } from 'd3-geo';

// Muted, dark-friendly tones so glowing pins stay the brightest thing on the map.
// Neighbouring countries never share a colour.
const PALETTE = ['#2f6f73', '#5d4b8c', '#8a6a3b', '#3f7a4d', '#7d3f64', '#365f93', '#7a7f3a'];
const OCEAN = '#0b1c33';

const SHORT_NAMES = {
  'United States of America': 'United States',
  'Dem. Rep. Congo': 'DR Congo',
  'Central African Rep.': 'Central African Rep.',
  'Bosnia and Herz.': 'Bosnia & Herz.',
  'Dominican Rep.': 'Dominican Rep.',
  'Eq. Guinea': 'Equatorial Guinea',
  'S. Sudan': 'South Sudan',
  'W. Sahara': 'Western Sahara',
  'Fr. S. Antarctic Lands': 'French Southern Lands',
  'Falkland Is.': 'Falkland Islands',
  'Solomon Is.': 'Solomon Islands',
};

function projection(w, h) {
  return geoEquirectangular().scale(w / (2 * Math.PI)).translate([w / 2, h / 2]).precision(0.1);
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export async function loadCountries(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Country data failed to load (${res.status})`);
  const world = await res.json();
  const geoms = world.objects.countries.geometries;
  const features = feature(world, world.objects.countries).features;

  // greedy colouring: pick the first palette colour no neighbour uses
  const adj = neighbors(geoms);
  const order = features.map((_, i) => i).sort((a, b) => adj[b].length - adj[a].length);
  const colorIdx = new Array(features.length).fill(-1);
  for (const i of order) {
    const used = new Set(adj[i].map((j) => colorIdx[j]));
    let c = 0;
    while (used.has(c) && c < PALETTE.length - 1) c++;
    colorIdx[i] = c;
  }

  const countries = features.map((f, i) => {
    const name = f.properties?.name || '';
    const [lng, lat] = geoCentroid(f);
    return { index: i, name, label: SHORT_NAMES[name] || name, lat, lng, area: geoArea(f), color: PALETTE[colorIdx[i]], feature: f };
  });
  // biggest first: used to decide which names to show when zoomed out
  const byArea = [...countries].sort((a, b) => b.area - a.area);

  const borders = mesh(world, world.objects.countries, (a, b) => a !== b);
  const coasts = mesh(world, world.objects.countries, (a, b) => a === b);

  return { countries, byArea, features, borders, coasts };
}

// Political map: each country filled with its colour.
export function paintPolitical(data, w = 4096, h = 2048) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const path = geoPath(projection(w, h), ctx);
  ctx.fillStyle = OCEAN;
  ctx.fillRect(0, 0, w, h);
  for (const country of data.countries) {
    ctx.beginPath();
    path(country.feature);
    ctx.fillStyle = country.color;
    ctx.fill();
  }
  return c;
}

// Transparent layer with border and coast lines, laid over either map.
export function paintLines(data, w = 4096, h = 2048) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const path = geoPath(projection(w, h), ctx);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(190, 220, 255, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  path(data.coasts);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  path(data.borders);
  ctx.stroke();
  return c;
}

// Hidden map where each country is painted in a unique colour, so finding the
// country under a point is a single pixel read.
const check = (id) => (id * 97 + 31) % 256;

export function makeLocator(data, w = 2048, h = 1024) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  const path = geoPath(projection(w, h), ctx);
  data.countries.forEach((country, i) => {
    const id = i + 1;
    ctx.beginPath();
    path(country.feature);
    ctx.fillStyle = `rgb(${id & 255}, ${(id >> 8) & 255}, ${check(id)})`;
    ctx.fill();
  });
  const pixels = ctx.getImageData(0, 0, w, h).data;
  return (lat, lng) => {
    const x = Math.min(w - 1, Math.max(0, Math.floor(((lng + 180) / 360) * w)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(((90 - lat) / 180) * h)));
    const k = (y * w + x) * 4;
    // edges are anti-aliased and blend two ids: the check byte rejects those pixels
    const id = pixels[k] + (pixels[k + 1] << 8);
    if (pixels[k + 3] !== 255 || id === 0 || id > data.countries.length || pixels[k + 2] !== check(id)) return null;
    return data.countries[id - 1];
  };
}
