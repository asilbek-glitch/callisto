// Storage for projects and likes.
//
// v1 keeps everything in this browser (localStorage), so likes and projects
// are only visible to the person who made them. Replace this module with a
// shared backend (e.g. Supabase / Postgres) so that everyone sees everyone's
// projects and likes. The rest of the app only uses the functions exported here.

const KEY = 'terra.projects.v1'; // key kept from the first version so saved projects still load
const LIKED_KEY = 'earthshine.liked.v1'; // key kept from an earlier name so saved shines still load

function read(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

function readProjects() {
  const list = read(KEY, []);
  // drop the sample pins that early builds shipped with, if any were saved
  return Array.isArray(list) ? list.filter((p) => p && !p.demo) : [];
}

export function loadProjects() {
  return readProjects().map((p) => ({ likes: 0, ...p }));
}

export function addProject(p) {
  const project = {
    ...p,
    likes: 0,
    id: `local:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    addedAt: new Date().toISOString(),
    checkedAt: new Date().toISOString(),
  };
  write(KEY, [...readProjects(), project]);
  return project;
}

export function updateProject(id, changes) {
  const list = readProjects().map((p) => (p.id === id ? { ...p, ...changes } : p));
  write(KEY, list);
  return list.find((p) => p.id === id);
}

export function removeProject(id) {
  write(KEY, readProjects().filter((p) => p.id !== id));
  const liked = new Set(read(LIKED_KEY, []));
  liked.delete(id);
  write(LIKED_KEY, [...liked]);
}

// ---------- likes: one per person per project ----------
export function hasLiked(id) {
  return new Set(read(LIKED_KEY, [])).has(id);
}

export function toggleLike(id) {
  const liked = new Set(read(LIKED_KEY, []));
  const nowLiked = !liked.has(id);
  nowLiked ? liked.add(id) : liked.delete(id);
  write(LIKED_KEY, [...liked]);
  const p = readProjects().find((x) => x.id === id);
  const likes = Math.max(0, (p?.likes || 0) + (nowLiked ? 1 : -1));
  updateProject(id, { likes });
  return { liked: nowLiked, likes };
}
