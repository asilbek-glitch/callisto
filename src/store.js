// v1 storage: demo pins + projects saved in this browser (localStorage).
// Swap this module for a real backend (e.g. Supabase / Postgres) so that
// everyone sees everyone's projects. The rest of the app only uses
// loadProjects / addProject / removeProject.

const KEY = 'terra.projects.v1';

// Demo pins: real open-source projects placed at the city where each one
// started. Marked `demo` so the UI labels them and they can be removed later.
const DEMO = [
  { repo: 'torvalds/linux', name: 'linux', description: 'The Linux kernel, started as a student project at the University of Helsinki.', language: 'C', lat: 60.17, lng: 24.94, place: 'Helsinki, Finland' },
  { repo: 'python/cpython', name: 'cpython', description: 'The Python programming language, born at CWI.', language: 'Python', lat: 52.37, lng: 4.9, place: 'Amsterdam, Netherlands' },
  { repo: 'ruby/ruby', name: 'ruby', description: 'The Ruby programming language.', language: 'Ruby', lat: 35.47, lng: 133.05, place: 'Matsue, Japan' },
  { repo: 'lua/lua', name: 'lua', description: 'The Lua programming language, created at PUC-Rio.', language: 'C', lat: -22.98, lng: -43.23, place: 'Rio de Janeiro, Brazil' },
  { repo: 'django/django', name: 'django', description: 'The web framework for perfectionists with deadlines.', language: 'Python', lat: 38.97, lng: -95.24, place: 'Lawrence, Kansas, USA' },
  { repo: 'erlang/otp', name: 'otp', description: 'Erlang/OTP, created at Ericsson.', language: 'Erlang', lat: 59.33, lng: 18.07, place: 'Stockholm, Sweden' },
  { repo: 'scala/scala', name: 'scala', description: 'The Scala programming language, designed at EPFL.', language: 'Scala', lat: 46.52, lng: 6.63, place: 'Lausanne, Switzerland' },
  { repo: 'JetBrains/kotlin', name: 'kotlin', description: 'The Kotlin programming language, started at JetBrains.', language: 'Kotlin', lat: 59.94, lng: 30.31, place: 'Saint Petersburg, Russia' },
  { repo: 'ocaml/ocaml', name: 'ocaml', description: 'The OCaml programming language, developed at Inria.', language: 'OCaml', lat: 48.84, lng: 2.1, place: 'Rocquencourt, France' },
  { repo: 'elixir-lang/elixir', name: 'elixir', description: 'Elixir, created by José Valim at Plataformatec.', language: 'Elixir', lat: -23.55, lng: -46.63, place: 'São Paulo, Brazil' },
].map((p) => ({
  ...p,
  id: `demo:${p.repo}`,
  demo: true,
  source: 'github',
  owner: p.repo.split('/')[0],
  avatar: `https://github.com/${p.repo.split('/')[0]}.png?size=96`,
  url: `https://github.com/${p.repo}`,
  stars: null,
}));

function readLocal() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeLocal(list) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function loadProjects() {
  return [...DEMO, ...readLocal()];
}

export function addProject(p) {
  const project = { ...p, id: `local:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`, addedAt: new Date().toISOString() };
  writeLocal([...readLocal(), project]);
  return project;
}

export function removeProject(id) {
  writeLocal(readLocal().filter((p) => p.id !== id));
}
