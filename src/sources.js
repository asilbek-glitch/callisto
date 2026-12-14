// Turns a link the user pastes into project details.
// GitHub and GitLab are fetched from their public APIs (no login needed).
// Any other URL is accepted, and the user types the name and description.

export function parseLink(raw) {
  let s = (raw || '').trim();
  if (!s) return null;

  // "owner/repo" shorthand means GitHub
  if (/^[\w.-]+\/[\w.-]+$/.test(s)) s = `https://github.com/${s}`;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;

  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;

  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);

  if (host === 'github.com' && parts.length >= 2) {
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/, '');
    return { kind: 'github', owner, repo, url: `https://github.com/${owner}/${repo}` };
  }
  if (host === 'gitlab.com' && parts.length >= 2) {
    // GitLab allows nested groups: stop at the "-" separator used for sub-pages
    const dash = parts.indexOf('-');
    const path = (dash === -1 ? parts : parts.slice(0, dash)).join('/').replace(/\.git$/, '');
    return { kind: 'gitlab', path, url: `https://gitlab.com/${path}` };
  }
  return { kind: 'other', url: url.href, host };
}

export async function fetchProject(link) {
  if (link.kind === 'github') {
    const res = await fetch(`https://api.github.com/repos/${link.owner}/${link.repo}`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.status === 404) throw new Error('Repository not found. Is it public?');
    if (res.status === 403 || res.status === 429)
      throw new Error('GitHub rate limit reached (60 lookups/hour without login). Try again later.');
    if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
    const r = await res.json();
    return {
      source: 'github',
      repo: r.full_name,
      name: r.name,
      owner: r.owner?.login,
      avatar: r.owner?.avatar_url,
      description: r.description || '',
      language: r.language || '',
      stars: r.stargazers_count ?? 0,
      url: r.html_url,
    };
  }

  if (link.kind === 'gitlab') {
    const res = await fetch(`https://gitlab.com/api/v4/projects/${encodeURIComponent(link.path)}`);
    if (res.status === 404) throw new Error('Project not found. Is it public?');
    if (!res.ok) throw new Error(`GitLab answered ${res.status}.`);
    const r = await res.json();
    return {
      source: 'gitlab',
      repo: r.path_with_namespace,
      name: r.name,
      owner: r.namespace?.full_path,
      avatar: r.avatar_url || r.namespace?.avatar_url || '',
      description: r.description || '',
      language: '',
      stars: r.star_count ?? 0,
      url: r.web_url,
    };
  }

  return null; // "other": filled in by hand
}
