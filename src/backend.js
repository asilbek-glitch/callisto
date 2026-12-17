// One data layer for the app.
// - cloud: Supabase (shared map, GitHub sign-in, live updates)
// - local: this browser only (used when Supabase isn't configured or can't be reached)
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import * as local from './store.js';

const configured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);

function fromRow(r) {
  return {
    id: r.id,
    source: r.source,
    repo: r.repo,
    name: r.name,
    owner: r.repo ? r.repo.split('/')[0] : '',
    avatar: r.avatar,
    description: r.description,
    pitch: r.pitch || '',
    language: r.language,
    stars: r.source === 'other' ? null : r.stars,
    likes: r.shines,
    lat: r.lat,
    lng: r.lng,
    url: r.url,
    addedBy: r.owner_login,
    ownerId: r.owner_id,
    ownerVerified: r.owner_verified,
    addedAt: r.created_at,
    hidden: r.hidden,
  };
}

// Database errors in words people understand
function friendly(error) {
  const msg = error?.message || String(error);
  if (error?.code === '23505' || /url_key/.test(msg)) return 'This project is already on the map.';
  if (/avatar_check/.test(msg)) return 'That avatar image is not allowed.';
  if (/pitch_check/.test(msg)) return 'The pitch can be at most 200 characters.';
  if (/JWT|not authenticated|permission denied/i.test(msg)) return 'Please sign in again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Could not reach the server. Check your connection.';
  return msg;
}

export async function createBackend() {
  if (!configured) return localBackend('not-configured');

  let createClient;
  try {
    ({ createClient } = await import('@supabase/supabase-js'));
  } catch {
    return localBackend('unreachable');
  }
  const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' },
  });

  // make sure the server answers before committing to cloud mode
  // (e.g. a page that blocks outside connections falls back to local mode)
  try {
    const check = sb.from('projects').select('id', { head: true, count: 'exact' }).limit(1);
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('no answer within 15 seconds')), 15000));
    const { error, status } = await Promise.race([check, timeout]);
    if (error) throw Object.assign(new Error(error.message || error.code || 'no details'), { status });
  } catch (err) {
    // say why, so a setup problem can be told apart from being offline
    const detail = err.status ? `the server answered ${err.status}${err.status === 404 ? ': the projects table is missing, run setup.sql' : ''}` : err.message || 'no answer';
    console.warn('Callisto: shared map not available, using this browser only.', detail, err);
    return localBackend('unreachable', detail);
  }

  let user = null;
  const myShines = new Set();
  const authListeners = new Set();

  async function loadMyShines() {
    myShines.clear();
    if (!user) return;
    const { data } = await sb.from('shines').select('project_id');
    for (const r of data || []) myShines.add(r.project_id);
  }

  function toUser(u) {
    if (!u) return null;
    const m = u.user_metadata || {};
    return { id: u.id, login: m.user_name || m.preferred_username || '', avatar: m.avatar_url || '' };
  }

  const { data: sess } = await sb.auth.getSession();
  user = toUser(sess.session?.user);
  await loadMyShines();
  sb.auth.onAuthStateChange(async (_event, session) => {
    const next = toUser(session?.user);
    if (next?.id === user?.id) return;
    user = next;
    await loadMyShines();
    authListeners.forEach((fn) => fn(user));
  });

  return {
    mode: 'cloud',
    get user() {
      return user;
    },
    onAuth(fn) {
      authListeners.add(fn);
    },
    async signIn() {
      const redirectTo = window.location.origin + window.location.pathname;
      const { error } = await sb.auth.signInWithOAuth({ provider: 'github', options: { redirectTo } });
      if (error) throw new Error(friendly(error));
    },
    async signOut() {
      await sb.auth.signOut();
    },

    async list() {
      // the API returns at most 1,000 rows per request, so page through
      const all = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from('projects').select('*').order('created_at').range(from, from + 999);
        if (error) throw new Error(friendly(error));
        all.push(...data);
        if (data.length < 1000) break;
      }
      return all.map(fromRow);
    },

    async add(p) {
      if (!user) throw new Error('Sign in with GitHub to add a project.');
      const row = {
        source: p.source,
        url: p.url,
        name: p.name,
        description: p.description || '',
        pitch: p.pitch || '',
        language: p.language || '',
        avatar: p.avatar || '',
        lat: p.lat,
        lng: p.lng,
      };
      const { data, error } = await sb.from('projects').insert(row).select('*').single();
      if (error) throw new Error(friendly(error));
      // stars come from the server a few minutes later; show what GitHub told us meanwhile
      return { ...fromRow(data), stars: data.stars || p.stars || 0, starsPending: true };
    },

    canRemove(p) {
      return Boolean(user && p.ownerId === user.id);
    },
    async remove(id) {
      const { error } = await sb.from('projects').delete().eq('id', id);
      if (error) throw new Error(friendly(error));
    },
    canReport(p) {
      return !p.ownerId || !user || p.ownerId !== user.id;
    },
    async report(p, reason, note) {
      if (!user) throw new Error('Sign in with GitHub to report a project.');
      const { error } = await sb.from('reports').insert({ project_id: p.id, reason, note });
      if (error?.code === '23505') throw new Error("You've already reported this project. Thanks.");
      if (error) throw new Error(friendly(error));
    },
    logFailure(url, stage, error) {
      // best effort, for the owner's eyes only; never let it break the page
      if (!user) return;
      sb.from('add_failures')
        .insert({ url: String(url || '').slice(0, 300), stage, error: String(error || '').slice(0, 300) })
        .then(({ error: e }) => e && console.warn('Could not record the failed add:', e.message), () => {});
    },
    async setPitch(id, pitch) {
      if (!user) throw new Error('Sign in with GitHub to edit your project.');
      const { data, error } = await sb.from('projects').update({ pitch }).eq('id', id).select('id');
      if (error) throw new Error(friendly(error));
      if (!data?.length) throw new Error('You can only edit your own projects.');
    },

    hasShined(id) {
      return myShines.has(id);
    },
    async toggleShine(p) {
      if (!user) throw new Error('Sign in with GitHub to shine projects.');
      if (p.ownerId === user.id) throw new Error("You can't shine your own project.");
      if (myShines.has(p.id)) {
        const { error } = await sb.from('shines').delete().eq('project_id', p.id);
        if (error) throw new Error(friendly(error));
        myShines.delete(p.id);
        return { liked: false, likes: Math.max(0, (p.likes || 0) - 1) };
      }
      const { error } = await sb.from('shines').insert({ project_id: p.id });
      if (error) throw new Error(friendly(error));
      myShines.add(p.id);
      return { liked: true, likes: (p.likes || 0) + 1 };
    },

    // live changes from everyone: new pins, removed pins, new shines and stars
    subscribe(onChange) {
      sb.channel('projects-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, (msg) => {
          if (msg.eventType === 'DELETE') onChange({ type: 'delete', id: msg.old.id });
          else if (msg.new.hidden) onChange({ type: 'delete', id: msg.new.id });
          else onChange({ type: msg.eventType === 'INSERT' ? 'insert' : 'update', project: fromRow(msg.new) });
        })
        .subscribe();
    },

    // projects someone saved in this browser before the shared map existed
    localLeftovers() {
      return local.loadProjects();
    },
    forgetLocal(id) {
      local.removeProject(id);
    },
    refreshStarsLocally: false,
  };
}

function localBackend(reason, detail = '') {
  return {
    mode: 'local',
    reason,
    detail,
    user: null,
    onAuth() {},
    async signIn() {},
    async signOut() {},
    async list() {
      return local.loadProjects();
    },
    async add(p) {
      return local.addProject(p);
    },
    canRemove() {
      return true;
    },
    async remove(id) {
      local.removeProject(id);
    },
    canReport() {
      return false; // nothing to report in a map only you can see
    },
    logFailure() {},
    async setPitch(id, pitch) {
      local.updateProject(id, { pitch });
    },
    hasShined(id) {
      return local.hasLiked(id);
    },
    async toggleShine(p) {
      return local.toggleLike(p.id);
    },
    subscribe() {},
    localLeftovers() {
      return [];
    },
    forgetLocal() {},
    refreshStarsLocally: true,
    updateLocal: local.updateProject,
  };
}
