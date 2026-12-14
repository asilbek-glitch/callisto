// How much a project stands out on the globe.
//
// Two signals, both from people rather than from the person who posted it:
//  - stars on GitHub / GitLab (an existing, public signal that is hard to fake in bulk)
//  - shines: likes given inside this app
//  - a small bonus when the person who added it owns the repository
// Both use a logarithm, so going from 0 to 10 matters as much as 100 to 1,000.
// A brand-new project with no stars and no shines stays small and dim.

export const TIERS = [
  { id: 'new', name: 'New', min: 0, note: 'Just added. No stars or shines yet.' },
  { id: 'rising', name: 'Rising', min: 0.8, note: 'People are starting to notice it.' },
  { id: 'notable', name: 'Notable', min: 2.2, note: 'Clearly valued by its community.' },
  { id: 'landmark', name: 'Landmark', min: 4, note: 'One of the most trusted projects on the map.' },
];

export function scoreOf(p) {
  const stars = Math.max(0, Number(p.stars) || 0);
  const likes = Math.max(0, Number(p.likes) || 0);
  // a small bonus when the person who added it owns the repository on GitHub
  const verified = p.ownerVerified ? 0.4 : 0;
  return Math.log10(1 + stars) + 1.5 * Math.log10(1 + likes) + verified;
}

export function tierOf(p) {
  const s = scoreOf(p);
  let tier = TIERS[0];
  for (const t of TIERS) if (s >= t.min) tier = t;
  return tier;
}

// 0 for a brand-new project, 1 at about 100,000 stars (or very many shines)
export function weightOf(p) {
  return Math.min(1, scoreOf(p) / 5.5);
}
