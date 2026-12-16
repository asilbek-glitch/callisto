import { createGlobe, colorFor } from './globe.js';
import { createBackend } from './backend.js';
import { tierOf, scoreOf } from './credibility.js';
import { loadCountries, paintPolitical, paintLines, makeLocator } from './countries.js';
import { parseLink, fetchProject } from './sources.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let projects = [];
let data = null; // the data layer: shared (Supabase) or this browser only

const globe = createGlobe($('scene'), {
  onReady: () => {
    $('loader').classList.add('done');
    ensureCountries().catch(() => {}); // fetch country data quietly once the globe is up
  },
});
boot();

async function boot() {
  data = await createBackend();
  try {
    projects = await data.list();
  } catch (err) {
    toast(err.message, 'err');
  }
  projects.forEach((p) => globe.addPin(p));
  updateStats();
  $('add-fineprint').textContent =
    data.mode === 'cloud'
      ? 'For now you can add GitHub repositories you own. Your GitHub username is shown on the pin. Stars are checked by the server within a few minutes.'
      : 'Preview build: projects you add are saved in this browser only.';
  if (data.refreshStarsLocally) refreshStars();
  setupAccount();
  data.subscribe(onLiveChange);
  // returning from GitHub sign-in: carry on with what the person was doing
  const intent = sessionStorage.getItem('callisto.intent');
  sessionStorage.removeItem('callisto.intent');
  if (intent === 'add' && data.user) $('btn-add').click();
  offerLeftovers();
}

// ---------- live updates from everyone ----------
function onLiveChange(ev) {
  if (ev.type === 'delete') {
    if (!projects.some((p) => p.id === ev.id)) return;
    projects = projects.filter((p) => p.id !== ev.id);
    globe.removePin(ev.id);
    if (current?.id === ev.id) closeCard();
    return updateStats();
  }
  const existing = projects.find((p) => p.id === ev.project.id);
  if (existing) return replaceProject({ ...existing, ...ev.project, starsPending: false });
  projects.push(ev.project);
  globe.addPin(ev.project);
  updateStats();
}

// ---------- account ----------
function setupAccount() {
  if (data.mode !== 'cloud') return;
  $('btn-account').classList.remove('hidden');
  renderAccount(data.user);
  data.onAuth((u) => {
    renderAccount(u);
    if (current) openCard(current, false);
    if (u) offerLeftovers();
  });
}

function renderAccount(u) {
  const btn = $('btn-account');
  btn.classList.toggle('signed-in', Boolean(u));
  $('account-avatar').classList.toggle('hidden', !u?.avatar);
  if (u?.avatar) $('account-avatar').src = u.avatar;
  $('account-label').textContent = u ? `@${u.login}` : 'Sign in';
  btn.setAttribute('aria-label', u ? `Account: @${u.login}` : 'Sign in with GitHub');
  $('account-login').textContent = u ? `@${u.login}` : '';
}

async function signIn(intent) {
  if (intent) sessionStorage.setItem('callisto.intent', intent);
  try {
    await data.signIn(); // leaves the page for GitHub and comes back signed in
  } catch (err) {
    toast(err.message, 'err');
  }
}

$('btn-account').onclick = (e) => {
  e.stopPropagation();
  if (!data?.user) return signIn();
  const open = $('account-menu').classList.toggle('hidden') === false;
  $('btn-account').setAttribute('aria-expanded', String(open));
};
$('btn-signout').onclick = async () => {
  $('account-menu').classList.add('hidden');
  await data.signOut();
  toast('Signed out.');
};
$('signin-go').onclick = () => signIn('add');

// projects saved in this browser before the shared map existed
function offerLeftovers() {
  if (data.mode !== 'cloud' || !data.user) return;
  const left = data
    .localLeftovers()
    .filter((p) => !projects.some((q) => sameLink(q.url) === sameLink(p.url)))
    .filter((p) => !ownershipProblem(parseLink(p.url), p));
  if (!left.length) return;
  toast(`${left.length} project${left.length === 1 ? ' is' : 's are'} saved only in this browser.`, '', [
    {
      label: 'Put on the shared map',
      primary: true,
      onClick: async () => {
        let ok = 0;
        let lastError = '';
        for (const p of left) {
          try {
            const added = await data.add(p);
            data.forgetLocal(p.id);
            if (!projects.some((q) => q.id === added.id)) {
              projects.push(added);
              globe.addPin(added);
            }
            ok++;
          } catch (err) {
            lastError = err.message;
            if (/already on the map/.test(lastError)) data.forgetLocal(p.id);
          }
        }
        updateStats();
        toast(ok ? `${ok} added to the shared map.${lastError ? ' Some could not be added: ' + lastError : ''}` : lastError, ok ? '' : 'err');
      },
    },
    { label: 'Not now' },
  ], 0);
}

// ---------- small messages ----------
let toastTimer = null;
function toast(text, kind = '', actions = [], ms = 4500) {
  clearTimeout(toastTimer);
  $('toast').className = `toast ${kind}`;
  $('toast-text').textContent = text;
  const box = $('toast-actions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = `btn btn-small ${a.primary ? 'btn-primary' : 'btn-ghost'}`;
    b.textContent = a.label;
    b.onclick = () => {
      $('toast').classList.add('hidden');
      a.onClick?.();
    };
    box.appendChild(b);
  }
  if (ms) toastTimer = setTimeout(() => $('toast').classList.add('hidden'), ms);
}

// ---------- hover tooltip ----------
const tooltip = $('tooltip');
globe.onHover((p, e, count = 1) => {
  if (!p) return tooltip.classList.add('hidden');
  tooltip.innerHTML =
    count > 1
      ? `<span class="dot" style="background:${colorFor(p)}"></span>${esc(p.name)} <span class="tooltip-more">+${count - 1} more here</span>`
      : `<span class="dot" style="background:${colorFor(p)}"></span>${esc(p.repo || p.name)}`;
  tooltip.style.left = `${e.clientX + 14}px`;
  tooltip.style.top = `${e.clientY + 14}px`;
  tooltip.classList.remove('hidden');
});

// ---------- project card ----------
let current = null;
globe.onClick((p, group) => {
  tooltip.classList.add('hidden');
  if (group) return openGroup(group);
  p ? openCard(p) : closeCard();
});

// several projects in one place: list them, most credible first
function openGroup(list) {
  closeCard();
  const sorted = [...list].sort((a, b) => scoreOf(b) - scoreOf(a));
  const where = locate ? locate(sorted[0].lat, sorted[0].lng)?.label : null;
  $('group-title').textContent = `${sorted.length} projects here`;
  $('group-sub').textContent = where ? `Near ${where}` : formatCoords(sorted[0].lat, sorted[0].lng);
  $('group-list').innerHTML = sorted
    .map(
      (p, i) => `<li><button class="group-item" data-i="${i}">
        <span class="dot" style="background:${colorFor(p)}"></span>
        <span class="group-name">${esc(p.name)}<span class="group-owner">${esc(p.owner || hostOf(p.url))}</span></span>
        <span class="group-tier" data-tier="${tierOf(p).id}">${tierOf(p).name}</span>
      </button></li>`
    )
    .join('');
  $('group-list').querySelectorAll('.group-item').forEach((b) => (b.onclick = () => openCard(sorted[Number(b.dataset.i)], false)));
  $('group').classList.remove('hidden');
  document.body.classList.add('sheet-open');
}
function closeGroup() {
  $('group').classList.add('hidden');
  if ($('card').classList.contains('hidden')) document.body.classList.remove('sheet-open');
}
$('group-close').onclick = closeGroup;

function openCard(p, fly = true) {
  closeGroup();
  current = p;
  globe.select(p.id);
  if (fly) globe.flyTo(p.lat, p.lng);

  const avatar = $('card-avatar');
  avatar.onerror = () => (avatar.style.display = 'none');
  avatar.style.display = p.avatar ? '' : 'none';
  if (p.avatar) avatar.src = p.avatar;
  $('card-owner').textContent = p.owner || hostOf(p.url);
  $('card-name').textContent = p.name;
  $('card-desc').textContent = p.description || 'No description yet.';

  const meta = [];
  if (p.language) meta.push(`<span class="chip"><span class="dot" style="background:${colorFor(p)}"></span>${esc(p.language)}</span>`);
  if (typeof p.stars === 'number')
    meta.push(`<span class="chip" title="Stars on ${p.source === 'gitlab' ? 'GitLab' : 'GitHub'}">${p.stars.toLocaleString()} ${p.source === 'gitlab' ? 'GitLab' : 'GitHub'} stars</span>`);
  $('card-meta').innerHTML = meta.join('');
  renderTrust(p);

  renderPlace(p);

  const link = $('card-link');
  link.href = p.url;
  link.textContent = p.source === 'github' ? 'Open on GitHub ↗' : p.source === 'gitlab' ? 'Open on GitLab ↗' : 'Open project ↗';
  const by = $('card-by');
  by.classList.toggle('hidden', !p.addedBy);
  by.innerHTML = p.addedBy
    ? `Added by <strong>@${esc(p.addedBy)}</strong>${p.ownerVerified ? ' <span class="verified" title="The person who added it owns this repository on GitHub">✓ Owner verified</span>' : ''}`
    : '';
  const canRemove = data?.canRemove(p);
  $('card-remove').classList.toggle('hidden', !canRemove);
  $('card-remove').textContent = data?.mode === 'cloud' ? 'Remove from the map' : 'Remove from this browser';
  $('card').classList.remove('hidden');
  document.body.classList.add('sheet-open');
}

function renderTrust(p) {
  const liked = data ? data.hasShined(p.id) : false;
  const btn = $('card-shine');
  btn.classList.toggle('on', liked);
  btn.setAttribute('aria-pressed', String(liked));
  $('card-shine-label').textContent = liked ? 'Shined' : 'Shine';
  $('card-shine-count').textContent = (p.likes || 0).toLocaleString();
  const tier = tierOf(p);
  $('card-tier').textContent = tier.name;
  $('card-tier').dataset.tier = tier.id;
  $('card-tier-note').textContent = tier.note;
}

let shining = false;
$('card-shine').onclick = async () => {
  if (!current || shining) return;
  if (data.mode === 'cloud' && !data.user) {
    return toast('Sign in with GitHub to shine projects. One shine per person keeps it fair.', '', [
      { label: 'Sign in', primary: true, onClick: () => signIn() },
    ]);
  }
  shining = true;
  try {
    const { liked, likes } = await data.toggleShine(current);
    replaceProject({ ...current, likes });
    const btn = $('card-shine');
    if (liked) {
      btn.classList.remove('burst');
      void btn.offsetWidth; // restart the animation
      btn.classList.add('burst');
    }
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    shining = false;
  }
};

function replaceProject(next) {
  projects = projects.map((p) => (p.id === next.id ? next : p));
  if (current && current.id === next.id) {
    current = next;
    renderTrust(next);
  }
  globe.updatePin(next);
  updateStats();
}

// GitHub stars change over time: re-check projects not looked at for 6 hours.
// Unauthenticated GitHub allows 60 lookups an hour, so check at most 20 per visit.
async function refreshStars() {
  const stale = projects
    .filter((p) => (p.source === 'github' || p.source === 'gitlab') && Date.now() - Date.parse(p.checkedAt || 0) > 6 * 3600e3)
    .slice(0, 20);
  for (const p of stale) {
    const link = parseLink(p.url);
    if (!link || link.kind === 'other') continue;
    try {
      const info = await fetchProject(link);
      const changes = { stars: info.stars, description: info.description || p.description, language: info.language || p.language, checkedAt: new Date().toISOString() };
      data.updateLocal?.(p.id, changes);
      replaceProject({ ...projects.find((x) => x.id === p.id), ...changes });
    } catch {
      break; // offline, blocked or rate-limited: try again next visit
    }
  }
}

function renderPlace(p) {
  const country = locate ? locate(p.lat, p.lng)?.label : null;
  $('card-place').textContent = `📍 ${[p.place || country, formatCoords(p.lat, p.lng)].filter(Boolean).join(' · ')}`;
}

// ---------- countries & map style ----------
let locate = null; // (lat, lng) => country or null, once the data has loaded
let countriesPromise = null;

function ensureCountries() {
  if (!countriesPromise) {
    countriesPromise = loadCountries(import.meta.env.BASE_URL + 'data/countries-50m.json').then((data) => {
      globe.setMapLayers({ political: paintPolitical(data), lines: paintLines(data), byArea: data.byArea });
      locate = makeLocator(data);
      if (current) renderPlace(current);
      return data;
    });
    countriesPromise.catch(() => (countriesPromise = null)); // allow a retry
  }
  return countriesPromise;
}

const SETTINGS_KEY = 'callisto.settings.v1';
const settings = (() => {
  try {
    return { style: 'realistic', names: true, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { style: 'realistic', names: true };
  }
})();

async function applySettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {}
  document.querySelectorAll('.style-opt').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.style === settings.style)));
  $('opt-names').checked = settings.names;
  $('opt-names').disabled = settings.style === 'realistic';
  if (settings.style === 'realistic') return globe.setMapStyle('realistic', false);
  status('map-status', 'Loading countries…');
  try {
    await ensureCountries();
    status('map-status', '');
    globe.setMapStyle(settings.style, settings.names);
  } catch {
    status('map-status', 'Country data could not load. Check your connection and try again.', 'err');
  }
}

document.querySelectorAll('.style-opt').forEach((b) =>
  b.addEventListener('click', () => {
    settings.style = b.dataset.style;
    applySettings();
  })
);
$('opt-names').addEventListener('change', (e) => {
  settings.names = e.target.checked;
  applySettings();
});

$('btn-settings').onclick = (e) => {
  e.stopPropagation();
  const open = $('settings').classList.toggle('hidden') === false;
  $('btn-settings').setAttribute('aria-expanded', String(open));
};
document.addEventListener('click', (e) => {
  if (!$('account-menu').contains(e.target) && !$('btn-account').contains(e.target)) $('account-menu').classList.add('hidden');
  if (!$('settings').contains(e.target) && e.target !== $('btn-settings')) {
    $('settings').classList.add('hidden');
    $('btn-settings').setAttribute('aria-expanded', 'false');
  }
});
applySettings();

function closeCard() {
  current = null;
  globe.select(null);
  $('card').classList.add('hidden');
  if ($('group').classList.contains('hidden')) document.body.classList.remove('sheet-open');
}

$('card-close').onclick = closeCard;
$('card-remove').onclick = () => {
  if (!current) return;
  const target = current;
  if (data.mode !== 'cloud') return removeProject(target);
  // ask inside the page: browser confirm dialogs are blocked in some places
  toast(`Remove “${target.name}” from the map for everyone?`, '', [
    { label: 'Remove', primary: true, onClick: () => removeProject(target) },
    { label: 'Cancel' },
  ], 0);
};

async function removeProject(target) {
  try {
    await data.remove(target.id);
  } catch (err) {
    return toast(err.message, 'err');
  }
  globe.removePin(target.id);
  projects = projects.filter((p) => p.id !== target.id);
  updateStats();
  if (current?.id === target.id) closeCard();
}

$('btn-random').onclick = () => {
  if (!projects.length) return;
  const others = projects.filter((p) => p !== current);
  openCard(others[Math.floor(Math.random() * others.length)] || projects[0]);
};

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('settings').classList.contains('hidden')) return $('settings').classList.add('hidden');
  if (!$('account-menu').classList.contains('hidden')) return $('account-menu').classList.add('hidden');
  if (picking) return stopPicking(false);
  if (!$('modal').classList.contains('hidden')) return closeModal();
  closeCard();
  closeGroup();
});

function updateStats() {
  $('stat-count').textContent = projects.length;
  $('stat-langs').textContent = new Set(projects.map((p) => p.language).filter(Boolean)).size;
  $('stat-landmarks').textContent = projects.filter((p) => tierOf(p).id === 'landmark').length;
  const plural = (id, one, many) => ($(id + '-l').textContent = Number($(id).textContent) === 1 ? one : many);
  plural('stat-count', 'project', 'projects');
  plural('stat-langs', 'language', 'languages');
  plural('stat-landmarks', 'landmark', 'landmarks');
  $('empty').classList.toggle('hidden', projects.length > 0);
  // nothing to fly to on an empty planet: hide the button rather than show a dead one
  $('btn-random').classList.toggle('hidden', projects.length === 0);
  document.body.classList.toggle('is-empty', projects.length === 0);
}

// ---------- add project ----------
const draft = { info: null, link: null, lat: null, lng: null };
let picking = false;

$('empty-add').onclick = () => $('btn-add').click();
$('btn-add').onclick = () => {
  if (!data) return;
  closeCard();
  const needsSignIn = data.mode === 'cloud' && !data.user;
  $('signin-step').classList.toggle('hidden', !needsSignIn);
  $('add-form').classList.toggle('hidden', needsSignIn);
  $('modal').classList.remove('hidden');
  setTimeout(() => (needsSignIn ? $('signin-go') : $('repo-input')).focus(), 50);
};
$('modal-close').onclick = closeModal;
$('modal').addEventListener('click', (e) => e.target === $('modal') && closeModal());

function closeModal() {
  $('modal').classList.add('hidden');
}

function status(id, text, kind = '') {
  const el = $(id);
  el.textContent = text;
  el.className = `status ${kind}`;
}

$('repo-input').addEventListener('keydown', (e) => e.key === 'Enter' && $('repo-fetch').click());
$('repo-input').addEventListener('input', () => {
  draft.info = null;
  $('preview').classList.add('hidden');
  $('manual').classList.add('hidden');
  refreshSubmit();
});

$('repo-fetch').onclick = async () => {
  const link = parseLink($('repo-input').value);
  draft.link = link;
  draft.info = null;
  $('preview').classList.add('hidden');
  $('manual').classList.add('hidden');
  if (!link) return status('repo-status', 'That does not look like a link.', 'err');
  const dup = findExisting(link.url);
  if (dup) {
    refreshSubmit();
    return showDuplicate(dup);
  }

  if (link.kind !== 'github' && ownershipProblem(link)) {
    refreshSubmit();
    return status('repo-status', ownershipProblem(link), 'err');
  }

  if (link.kind === 'other') {
    status('repo-status', `Not GitHub or GitLab, so add a name and description for ${link.host}.`);
    $('manual').classList.remove('hidden');
    $('manual-name').focus();
    return refreshSubmit();
  }

  status('repo-status', 'Fetching…');
  $('repo-fetch').disabled = true;
  try {
    draft.info = await fetchProject(link);
    // the API may return the canonical name (e.g. a renamed repo), so check again
    const dupAfter = findExisting(draft.info.url);
    if (dupAfter) {
      draft.info = null;
      return showDuplicate(dupAfter);
    }
    const problem = ownershipProblem(link, draft.info);
    if (problem) return status('repo-status', problem, 'err');
    status('repo-status', 'Found it.', 'ok');
    renderPreview(draft.info);
  } catch (err) {
    if (err instanceof TypeError && data.mode === 'cloud') {
      status('repo-status', 'Could not reach GitHub from here. Try again in a moment.', 'err');
    } else if (err instanceof TypeError) {
      // network blocked or offline: let the person fill in the details by hand
      draft.link = { kind: 'other', url: link.url, host: hostOf(link.url) };
      status('repo-status', 'Could not reach the server from here, so add a name and description by hand.', 'err');
      $('manual-name').value = link.repo || (link.path || '').split('/').pop() || '';
      $('manual').classList.remove('hidden');
    } else {
      status('repo-status', err.message || 'Could not reach the server.', 'err');
    }
  } finally {
    $('repo-fetch').disabled = false;
    refreshSubmit();
  }
};

['manual-name', 'manual-desc'].forEach((id) => $(id).addEventListener('input', refreshSubmit));

function renderPreview(p) {
  $('preview').innerHTML = `
    ${p.avatar ? `<img class="avatar" src="${esc(p.avatar)}" alt="" onerror="this.remove()" />` : ''}
    <div>
      <div class="card-owner">${esc(p.owner)}</div>
      <div class="preview-name">${esc(p.name)}</div>
      <div class="preview-desc">${esc(p.description || 'No description')}</div>
      <div class="card-meta">
        ${p.language ? `<span class="chip">${esc(p.language)}</span>` : ''}
        <span class="chip">★ ${Number(p.stars).toLocaleString()}</span>
      </div>
    </div>`;
  $('preview').classList.remove('hidden');
}

// rounding to 1 decimal ≈ 11 km: enough to place a glow, not enough to find a house
const round1 = (x) => Math.round(x * 10) / 10;

function setLocation(lat, lng, how) {
  draft.lat = round1(lat);
  draft.lng = round1(lng);
  const country = locate ? locate(lat, lng)?.label : null;
  status('loc-status', `${how}: ${[country, formatCoords(draft.lat, draft.lng)].filter(Boolean).join(' · ')} (rounded to ~10 km)`, 'ok');
  refreshSubmit();
}

$('loc-geo').onclick = () => {
  if (!navigator.geolocation) return status('loc-status', 'Your browser does not share location. Use “Pick on globe”.', 'err');
  status('loc-status', 'Asking your browser…');
  navigator.geolocation.getCurrentPosition(
    (pos) => setLocation(pos.coords.latitude, pos.coords.longitude, 'Your location'),
    () => status('loc-status', 'Location was blocked or unavailable. Use “Pick on globe”.', 'err'),
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
  );
};

$('loc-pick').onclick = () => {
  picking = true;
  $('modal').classList.add('hidden');
  $('pick-hint').classList.remove('hidden');
  globe.setAutoRotate(false);
  globe.setGlobeClick(({ lat, lng }) => {
    setLocation(lat, lng, 'Picked');
    stopPicking(true);
  });
};
$('pick-cancel').onclick = () => stopPicking(false);

function stopPicking() {
  picking = false;
  globe.setGlobeClick(null);
  $('pick-hint').classList.add('hidden');
  $('modal').classList.remove('hidden');
}

// one pin per project: compare links without case, "www.", trailing slashes or ".git"
function sameLink(url) {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\.git$/, '').replace(/\/+$/, '')).toLowerCase();
  } catch {
    return String(url).toLowerCase();
  }
}
function findExisting(url) {
  const key = sameLink(url);
  return projects.find((p) => sameLink(p.url) === key) || null;
}
function showDuplicate(existing) {
  const el = $('repo-status');
  el.className = 'status err';
  el.innerHTML = '';
  el.append('This project is already on the map. ');
  const btn = document.createElement('button');
  btn.className = 'linklike';
  btn.textContent = 'Show it';
  btn.onclick = () => {
    closeModal();
    openCard(existing);
  };
  el.append(btn);
}

// For now the shared map only takes GitHub repositories owned by the person adding
// them. The server checks this too; this just says so before they pick a place.
function ownershipProblem(link, info) {
  if (data.mode !== 'cloud' || !link) return '';
  if (link.kind !== 'github') return 'For now, only GitHub repositories you own can be added.';
  const login = data.user?.login || '';
  const owner = info?.owner || link.owner || '';
  if (login && owner.toLowerCase() !== login.toLowerCase()) {
    return `You can only add your own repositories (github.com/${login}/…). This one belongs to ${owner}.`;
  }
  return '';
}

function refreshSubmit() {
  if (ownershipProblem(draft.link, draft.info)) return ($('submit').disabled = true);
  if (draft.link && findExisting(draft.info?.url || draft.link.url)) return ($('submit').disabled = true);
  const hasInfo = draft.info || (draft.link?.kind === 'other' && $('manual-name').value.trim());
  $('submit').disabled = !(hasInfo && draft.lat !== null);
}

$('submit').onclick = async () => {
  const info = draft.info || {
    source: 'other',
    repo: '',
    name: $('manual-name').value.trim(),
    owner: '',
    avatar: '',
    description: $('manual-desc').value.trim(),
    language: '',
    stars: null,
    url: draft.link.url,
  };
  $('submit').disabled = true;
  $('submit').textContent = 'Lighting up…';
  let project;
  try {
    project = await data.add({ ...info, lat: draft.lat, lng: draft.lng });
  } catch (err) {
    status('loc-status', err.message, 'err');
    return;
  } finally {
    $('submit').textContent = 'Light it up ✦';
    refreshSubmit();
  }
  // a live update may already have added it
  if (!projects.some((p) => p.id === project.id)) {
    projects.push(project);
    globe.addPin(project);
  }
  updateStats();
  closeModal();
  resetDraft();
  openCard(project);
};

function resetDraft() {
  Object.assign(draft, { info: null, link: null, lat: null, lng: null });
  $('repo-input').value = '';
  $('manual-name').value = '';
  $('manual-desc').value = '';
  $('preview').classList.add('hidden');
  $('manual').classList.add('hidden');
  status('repo-status', '');
  status('loc-status', 'Location is rounded to about 10 km. Your exact position is never stored.');
  refreshSubmit();
}

function formatCoords(lat, lng) {
  return `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(1)}° ${lng >= 0 ? 'E' : 'W'}`;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
