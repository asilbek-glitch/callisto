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
  new Set(projects.map(personKey)).forEach(syncPerson);
  updateStats();
  $('add-fineprint').textContent =
    data.mode === 'cloud'
      ? 'For now you can add GitHub repositories you own. Your GitHub username is shown on the pin. Stars are checked by the server within a few minutes.'
      : data.reason === 'unreachable'
        ? `Couldn't reach the shared map (${data.detail}), so projects you add are saved in this browser only.`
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
    const gone = projects.find((p) => p.id === ev.id);
    if (!gone) return;
    projects = projects.filter((p) => p.id !== ev.id);
    syncPerson(personKey(gone));
    return updateStats();
  }
  const existing = projects.find((p) => p.id === ev.project.id);
  if (existing) return replaceProject({ ...existing, ...ev.project, starsPending: false });
  projects.push(ev.project);
  syncPerson(personKey(ev.project));
  updateStats();
}

// ---------- account ----------
function setupAccount() {
  if (data.mode !== 'cloud') return;
  $('btn-account').classList.remove('hidden');
  renderAccount(data.user);
  data.onAuth((u) => {
    renderAccount(u);
    if (openKey && people.get(openKey)) renderPerson(people.get(openKey));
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
              syncPerson(personKey(added));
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

// ---------- people: one light per person ----------
// A person is whoever added the projects (their account on the shared map,
// or the repository owner in browser-only mode). Their light sits where they
// added their newest project and is as bright as their best project.
const people = new Map(); // key -> person currently on the globe
let openKey = null; // the person whose panel is open

function personKey(p) {
  if (p.ownerId) return 'u:' + p.ownerId;
  return 'o:' + String(p.owner || hostOf(p.url)).toLowerCase();
}
const byStars = (a, b) => (Number(b.stars) || 0) - (Number(a.stars) || 0) || (b.likes || 0) - (a.likes || 0) || String(a.name).localeCompare(String(b.name));

function buildPerson(key) {
  const own = projects.filter((p) => personKey(p) === key);
  if (!own.length) return null;
  // top project: the most credible (stars and shines); the rest by GitHub stars
  const top = own.reduce((best, p) => (scoreOf(p) > scoreOf(best) ? p : best));
  const rest = own.filter((p) => p !== top).sort(byStars);
  const newest = own.reduce((a, b) => (Date.parse(b.addedAt || 0) > Date.parse(a.addedAt || 0) ? b : a));
  const login = top.addedBy || top.owner || '';
  return {
    id: 'person:' + key,
    key,
    login,
    name: login ? '@' + login : hostOf(top.url),
    repo: key, // stable colour seed
    avatar: own.find((p) => p.avatar)?.avatar || '',
    profile: top.source === 'github' && login ? `https://github.com/${login}` : '',
    language: top.language,
    stars: top.stars,
    likes: top.likes,
    ownerVerified: top.ownerVerified,
    lat: newest.lat,
    lng: newest.lng,
    place: newest.place,
    projects: [top, ...rest],
    top,
  };
}

// bring one person's light up to date after their projects changed
function syncPerson(key) {
  const before = people.get(key);
  const after = buildPerson(key);
  if (!after) {
    if (before) globe.removePin(before.id);
    people.delete(key);
    if (openKey === key) closePerson();
    return;
  }
  people.set(key, after);
  if (before && before.lat === after.lat && before.lng === after.lng && colorFor(before) === colorFor(after)) {
    globe.updatePin(after);
  } else {
    if (before) globe.removePin(before.id);
    globe.addPin(after);
    if (openKey === key) globe.select(after.id);
  }
  if (openKey === key) renderPerson(after);
}
const personOf = (p) => people.get(personKey(p));

// ---------- hover tooltip ----------
const tooltip = $('tooltip');
const countLabel = (n, one, many) => `${n} ${n === 1 ? one : many}`;
globe.onHover((person, e, count = 1) => {
  if (!person) return tooltip.classList.add('hidden');
  const more = count > 1 ? ` <span class="tooltip-more">+${countLabel(count - 1, 'more person', 'more people')} here</span>` : ` <span class="tooltip-more">${countLabel(person.projects.length, 'project', 'projects')}</span>`;
  tooltip.innerHTML = `<span class="dot" style="background:${colorFor(person)}"></span>${esc(person.name)}${more}`;
  tooltip.style.left = `${e.clientX + 14}px`;
  tooltip.style.top = `${e.clientY + 14}px`;
  tooltip.classList.remove('hidden');
});

globe.onClick((person, group) => {
  tooltip.classList.add('hidden');
  if (group) return openGroup(group);
  person ? openPerson(person) : closePerson();
});

// several people close together: list them, most credible first
function openGroup(list) {
  closePerson();
  const sorted = [...list].sort((a, b) => scoreOf(b) - scoreOf(a));
  const where = locate ? locate(sorted[0].lat, sorted[0].lng)?.label : null;
  $('group-title').textContent = `${countLabel(sorted.length, 'person', 'people')} here`;
  $('group-sub').textContent = where ? `Near ${where}` : formatCoords(sorted[0].lat, sorted[0].lng);
  $('group-list').innerHTML = sorted
    .map(
      (u, i) => `<li><button class="group-item" data-i="${i}">
        ${u.avatar ? `<img class="group-avatar" src="${esc(u.avatar)}" alt="" />` : `<span class="dot" style="background:${colorFor(u)}"></span>`}
        <span class="group-name">${esc(u.name)}<span class="group-owner">${esc(countLabel(u.projects.length, 'project', 'projects'))} · top: ${esc(u.top.name)}</span></span>
        <span class="group-tier" data-tier="${tierOf(u).id}">${tierOf(u).name}</span>
      </button></li>`
    )
    .join('');
  $('group-list').querySelectorAll('.group-item').forEach((b) => (b.onclick = () => openPerson(sorted[Number(b.dataset.i)], false)));
  $('group').classList.remove('hidden');
  document.body.classList.add('sheet-open');
}
function closeGroup() {
  $('group').classList.add('hidden');
  if ($('person').classList.contains('hidden')) document.body.classList.remove('sheet-open');
}
$('group-close').onclick = closeGroup;

// ---------- a person's projects ----------
const STAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.85 6.08 6.65.77-4.93 4.53 1.32 6.57L12 17.27l-5.89 3.28 1.32-6.57L2.5 9.45l6.65-.77z"/></svg>';

function openPerson(person, fly = true) {
  closeGroup();
  openKey = person.key;
  globe.select(person.id);
  if (fly) globe.flyTo(person.lat, person.lng);
  renderPerson(person);
  $('person').classList.remove('hidden');
  document.body.classList.add('sheet-open');
}

function renderPerson(person) {
  const avatar = $('person-avatar');
  avatar.onerror = () => (avatar.style.display = 'none');
  avatar.style.display = person.avatar ? '' : 'none';
  if (person.avatar && avatar.getAttribute('src') !== person.avatar) avatar.src = person.avatar;
  $('person-name').textContent = person.name;
  const country = locate ? locate(person.lat, person.lng)?.label : null;
  $('person-sub').textContent = [countLabel(person.projects.length, 'project', 'projects'), person.place || country || formatCoords(person.lat, person.lng)].join(' · ');
  const profile = $('person-profile');
  profile.classList.toggle('hidden', !person.profile);
  if (person.profile) profile.href = person.profile;

  $('person-list').innerHTML = person.projects
    .map((p, i) => {
      const isTop = i === 0;
      const tier = tierOf(p);
      const site = p.source === 'github' ? 'GitHub' : p.source === 'gitlab' ? 'GitLab' : hostOf(p.url);
      const meta = [];
      if (p.language) meta.push(`<span><span class="dot" style="background:${colorFor(p)}"></span>${esc(p.language)}</span>`);
      if (typeof p.stars === 'number') meta.push(`<span title="Stars on ${site}">★ ${p.stars.toLocaleString()}</span>`);
      if (tier.id !== 'new') meta.push(`<span class="group-tier" data-tier="${tier.id}">${tier.name}</span>`);
      const liked = data ? data.hasShined(p.id) : false;
      return `<li class="proj${isTop ? ' top' : ''}">
        <a class="proj-link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" title="Open on ${esc(site)}">
          ${isTop && person.projects.length > 1 ? '<span class="proj-badge">Top project</span>' : ''}
          <span class="proj-name">${esc(p.name)}<span class="proj-go" aria-hidden="true">↗</span></span>
          ${p.pitch || p.description ? `<span class="proj-desc">${esc(p.pitch || p.description)}</span>` : ''}
          ${meta.length ? `<span class="proj-meta">${meta.join('')}</span>` : ''}
        </a>
        <div class="proj-actions">
          <button class="shine shine-sm${liked ? ' on' : ''}" data-id="${esc(p.id)}" aria-pressed="${liked}" title="${liked ? 'Shined' : 'Shine this project'}">${STAR_ICON}<span class="shine-count">${(p.likes || 0).toLocaleString()}</span></button>
          ${data?.canRemove(p) ? `<button class="proj-remove proj-pitch" data-id="${esc(p.id)}" title="Edit the short pitch shown in Explore">${p.pitch ? 'Edit pitch' : 'Add pitch'}</button><button class="proj-remove" data-id="${esc(p.id)}" title="${data.mode === 'cloud' ? 'Remove from the map' : 'Remove from this browser'}">Remove</button>` : ''}
        </div>
      </li>`;
    })
    .join('');
  $('person-list').querySelectorAll('.shine').forEach((b) => (b.onclick = () => shine(b.dataset.id)));
  $('person-list').querySelectorAll('.proj-remove:not(.proj-pitch)').forEach((b) => (b.onclick = () => askRemove(b.dataset.id)));
  $('person-list').querySelectorAll('.proj-pitch').forEach((b) => (b.onclick = () => editPitch(b)));
}

function editPitch(btn) {
  const p = projects.find((x) => x.id === btn.dataset.id);
  const row = btn.closest('.proj');
  if (!p || row.nextElementSibling?.classList.contains('pitch-edit')) return;
  const box = document.createElement('li');
  box.className = 'pitch-edit';
  box.innerHTML = `<textarea class="input" rows="3" maxlength="200" placeholder="What is it, and who is it for?"></textarea>
    <div class="pitch-edit-row"><span class="status"><span class="n">0</span>/200</span>
    <button class="btn btn-ghost btn-small" data-act="cancel">Cancel</button><button class="btn btn-primary btn-small" data-act="save">Save</button></div>`;
  row.after(box);
  const ta = box.querySelector('textarea');
  const n = box.querySelector('.n');
  ta.value = p.pitch || '';
  n.textContent = ta.value.length;
  ta.oninput = () => (n.textContent = ta.value.length);
  ta.focus();
  box.querySelector('[data-act=cancel]').onclick = () => box.remove();
  box.querySelector('[data-act=save]').onclick = async (e) => {
    const pitch = ta.value.trim();
    e.target.disabled = true;
    try {
      await data.setPitch(p.id, pitch);
      replaceProject({ ...projects.find((x) => x.id === p.id), pitch });
      toast('Pitch saved.', 'ok');
    } catch (err) {
      e.target.disabled = false;
      toast(err.message, 'err');
    }
  };
}

function closePerson() {
  openKey = null;
  globe.select(null);
  $('person').classList.add('hidden');
  if ($('group').classList.contains('hidden')) document.body.classList.remove('sheet-open');
}
$('person-close').onclick = closePerson;

let shining = false;
async function shine(id) {
  const p = projects.find((x) => x.id === id);
  if (!p || shining) return;
  if (data.mode === 'cloud' && !data.user) {
    return toast('Sign in with GitHub to shine projects. One shine per person keeps it fair.', '', [
      { label: 'Sign in', primary: true, onClick: () => signIn() },
    ]);
  }
  shining = true;
  try {
    const { liked, likes } = await data.toggleShine(p);
    replaceProject({ ...p, likes });
    if (liked) document.querySelectorAll(`.shine[data-id="${CSS.escape(id)}"]`).forEach((b) => b.classList.add('burst'));
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    shining = false;
  }
}

function replaceProject(next) {
  projects = projects.map((p) => (p.id === next.id ? next : p));
  syncPerson(personKey(next));
  refreshFeedCard(next);
  updateStats();
}

// ---------- explore: scroll through projects one at a time ----------
// Hidden until enough people are on the map that the feed doesn't run dry.
// Add ?preview-feed to the address to see it earlier.
const FEED_MIN_PEOPLE = 50;
const feedPreview = new URLSearchParams(location.search).has('preview-feed');
const feedAvailable = () => projects.length > 0 && (people.size >= FEED_MIN_PEOPLE || feedPreview);

let feedList = [];
let feedShown = 0;
let feedObserver = null;

// Order: every person's top project first (best first), so no one person fills the
// start of the feed, then their other projects. Every fourth card is the newest
// project not shown yet, so new people get seen too.
function feedOrder() {
  const tops = [...people.values()].map((u) => u.top).sort((a, b) => scoreOf(b) - scoreOf(a));
  const topIds = new Set(tops.map((p) => p.id));
  const ranked = [...tops, ...projects.filter((p) => !topIds.has(p.id)).sort((a, b) => scoreOf(b) - scoreOf(a))];
  const fresh = [...projects].sort((a, b) => Date.parse(b.addedAt || 0) - Date.parse(a.addedAt || 0));
  const out = [];
  const seen = new Set();
  const take = (list, from) => {
    while (from.i < list.length) {
      const p = list[from.i++];
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
      return true;
    }
    return false;
  };
  const r = { i: 0 };
  const f = { i: 0 };
  while (out.length < projects.length) {
    for (let k = 0; k < 3; k++) take(ranked, r);
    take(fresh, f);
  }
  return out;
}

function feedImage(p) {
  // GitHub draws a preview card for every public repository
  if (p.source === 'github' && p.repo) return `https://opengraph.githubassets.com/1/${p.repo.split('/').map(encodeURIComponent).join('/')}`;
  return '';
}

function feedCard(p) {
  const person = personOf(p);
  const country = locate ? locate(p.lat, p.lng)?.label : null;
  const site = p.source === 'github' ? 'GitHub' : p.source === 'gitlab' ? 'GitLab' : hostOf(p.url);
  const tier = tierOf(p);
  const liked = data ? data.hasShined(p.id) : false;
  const img = feedImage(p);
  const meta = [];
  if (p.language) meta.push(`<span><span class="dot" style="background:${colorFor(p)}"></span>${esc(p.language)}</span>`);
  if (typeof p.stars === 'number') meta.push(`<span title="Stars on ${esc(site)}">★ ${p.stars.toLocaleString()}</span>`);
  if (tier.id !== 'new') meta.push(`<span class="group-tier" data-tier="${tier.id}">${tier.name}</span>`);
  const text = p.pitch || p.description;
  return `<article class="feed-card" data-id="${esc(p.id)}">
    <div class="feed-inner">
      <div class="feed-media" style="--hue:${[...String(p.name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)}">
        ${img ? `<img src="${esc(img)}" alt="" loading="lazy" onerror="this.remove()" />` : ''}
        <span class="feed-initial" aria-hidden="true">${esc(String(p.name).slice(0, 1).toUpperCase())}</span>
      </div>
      <div class="feed-who">
        ${person?.avatar ? `<img class="feed-avatar" src="${esc(person.avatar)}" alt="" />` : ''}
        <span>${esc(person?.name || p.owner || '')}${country ? ` · ${esc(country)}` : ''}</span>
      </div>
      <h3 class="feed-name">${esc(p.name)}</h3>
      <p class="feed-pitch${text ? '' : ' feed-pitch-none'}">${esc(text || 'No description yet.')}</p>
      ${meta.length ? `<div class="proj-meta">${meta.join('')}</div>` : ''}
      <div class="feed-actions">
        <button class="shine${liked ? ' on' : ''}" data-id="${esc(p.id)}" aria-pressed="${liked}">${STAR_ICON}<span>${liked ? 'Shined' : 'Shine'}</span><span class="shine-count">${(p.likes || 0).toLocaleString()}</span></button>
        <a class="btn btn-primary" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Open on ${esc(site)} ↗</a>
        <button class="btn btn-ghost feed-globe" data-id="${esc(p.id)}" aria-label="Show on globe" title="Show on globe"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg><span class="btn-label">Show on globe</span></button>
      </div>
    </div>
  </article>`;
}

function feedMore() {
  const next = feedList.slice(feedShown, feedShown + 12);
  if (!next.length) return;
  feedShown += next.length;
  const scroll = $('feed-scroll');
  scroll.insertAdjacentHTML('beforeend', next.map(feedCard).join(''));
  if (feedShown >= feedList.length) {
    scroll.insertAdjacentHTML('beforeend', `<div class="feed-end"><p>That's everyone for now.</p><button class="btn btn-primary" id="feed-add">+ Add your project</button></div>`);
    $('feed-add').onclick = () => {
      closeFeed();
      $('btn-add').click();
    };
  }
  feedObserver?.disconnect();
  const cards = scroll.querySelectorAll('.feed-card');
  const last = cards[cards.length - 1];
  if (feedShown < feedList.length && last) {
    feedObserver = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && feedMore(), { root: scroll, rootMargin: '200% 0px' });
    feedObserver.observe(last);
  }
}

function openFeed() {
  if (!projects.length) return;
  closePerson();
  closeGroup();
  feedList = feedOrder();
  feedShown = 0;
  $('feed-scroll').innerHTML = '';
  $('feed-scroll').scrollTop = 0;
  feedMore();
  $('feed').classList.remove('hidden');
  document.body.classList.add('feed-open');
  globe.setAutoRotate?.(false);
}
function closeFeed() {
  feedObserver?.disconnect();
  $('feed').classList.add('hidden');
  document.body.classList.remove('feed-open');
  globe.setAutoRotate?.(true);
}
const feedOpen = () => !$('feed').classList.contains('hidden');

$('btn-explore').onclick = openFeed;
$('feed-close').onclick = closeFeed;
$('feed-scroll').addEventListener('click', (e) => {
  const shineBtn = e.target.closest('.shine');
  if (shineBtn) return shine(shineBtn.dataset.id);
  const globeBtn = e.target.closest('.feed-globe');
  if (globeBtn) {
    const p = projects.find((x) => x.id === globeBtn.dataset.id);
    closeFeed();
    if (p && personOf(p)) openPerson(personOf(p));
  }
});
// arrow keys and j/k move one card at a time
document.addEventListener('keydown', (e) => {
  if (!feedOpen() || e.target.closest?.('input, textarea')) return;
  const dir = { ArrowDown: 1, j: 1, PageDown: 1, ArrowUp: -1, k: -1, PageUp: -1 }[e.key];
  if (!dir) return;
  e.preventDefault();
  const scroll = $('feed-scroll');
  scroll.scrollBy({ top: dir * scroll.clientHeight, behavior: 'smooth' });
});

// keep counts on feed cards in step after a shine or a live update
function refreshFeedCard(p) {
  if (!feedOpen()) return;
  const btn = $('feed-scroll').querySelector(`.shine[data-id="${CSS.escape(p.id)}"]`);
  if (!btn) return;
  const liked = data.hasShined(p.id);
  btn.classList.toggle('on', liked);
  btn.setAttribute('aria-pressed', String(liked));
  btn.children[1].textContent = liked ? 'Shined' : 'Shine';
  btn.querySelector('.shine-count').textContent = (p.likes || 0).toLocaleString();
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

// ---------- countries & map style ----------
let locate = null; // (lat, lng) => country or null, once the data has loaded
let countriesPromise = null;

function ensureCountries() {
  if (!countriesPromise) {
    countriesPromise = loadCountries(import.meta.env.BASE_URL + 'data/countries-50m.json').then((data) => {
      globe.setMapLayers({ political: paintPolitical(data), lines: paintLines(data), byArea: data.byArea });
      locate = makeLocator(data);
      if (openKey && people.get(openKey)) renderPerson(people.get(openKey));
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

function askRemove(id) {
  const target = projects.find((p) => p.id === id);
  if (!target) return;
  if (data.mode !== 'cloud') return removeProject(target);
  // ask inside the page: browser confirm dialogs are blocked in some places
  toast(`Remove “${target.name}” from the map for everyone?`, '', [
    { label: 'Remove', primary: true, onClick: () => removeProject(target) },
    { label: 'Cancel' },
  ], 0);
}

async function removeProject(target) {
  try {
    await data.remove(target.id);
  } catch (err) {
    return toast(err.message, 'err');
  }
  projects = projects.filter((p) => p.id !== target.id);
  syncPerson(personKey(target));
  updateStats();
}

$('btn-random').onclick = () => {
  const all = [...people.values()];
  if (!all.length) return;
  const others = all.filter((u) => u.key !== openKey);
  openPerson(others[Math.floor(Math.random() * others.length)] || all[0]);
};

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (feedOpen()) return closeFeed();
  if (!$('settings').classList.contains('hidden')) return $('settings').classList.add('hidden');
  if (!$('account-menu').classList.contains('hidden')) return $('account-menu').classList.add('hidden');
  if (picking) return stopPicking(false);
  if (!$('modal').classList.contains('hidden')) return closeModal();
  closePerson();
  closeGroup();
});

function updateStats() {
  $('stat-count').textContent = projects.length;
  $('stat-people').textContent = people.size;
  $('stat-landmarks').textContent = projects.filter((p) => tierOf(p).id === 'landmark').length;
  const plural = (id, one, many) => ($(id + '-l').textContent = Number($(id).textContent) === 1 ? one : many);
  plural('stat-count', 'project', 'projects');
  plural('stat-people', 'person', 'people');
  plural('stat-landmarks', 'landmark', 'landmarks');
  $('empty').classList.toggle('hidden', projects.length > 0);
  // nothing to fly to on an empty planet: hide the button rather than show a dead one
  $('btn-random').classList.toggle('hidden', projects.length === 0);
  $('btn-explore').classList.toggle('hidden', !feedAvailable());
  document.body.classList.toggle('is-empty', projects.length === 0);
}

// ---------- add project ----------
const draft = { info: null, link: null, lat: null, lng: null };
let picking = false;

$('empty-add').onclick = () => $('btn-add').click();
$('btn-add').onclick = () => {
  if (!data) return;
  closePerson();
  closeGroup();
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

$('pitch-input').addEventListener('input', () => ($('pitch-count').textContent = $('pitch-input').value.length));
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
    if (personOf(existing)) openPerson(personOf(existing));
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
    project = await data.add({ ...info, pitch: $('pitch-input').value.trim(), lat: draft.lat, lng: draft.lng });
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
    syncPerson(personKey(project));
  }
  updateStats();
  closeModal();
  resetDraft();
  if (personOf(project)) openPerson(personOf(project));
};

function resetDraft() {
  Object.assign(draft, { info: null, link: null, lat: null, lng: null });
  $('repo-input').value = '';
  $('manual-name').value = '';
  $('manual-desc').value = '';
  $('pitch-input').value = '';
  $('pitch-count').textContent = '0';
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
