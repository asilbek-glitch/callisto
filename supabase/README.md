# Connecting Callisto to Supabase

About 15 minutes. You need a GitHub account and a free Supabase account.

**Keep these private and never paste them into a chat, an issue or the code:**
your database password, the GitHub *client secret*, Supabase's *secret* / *service_role* key, and any GitHub token.
The only two values that are safe to share are the **Project URL** and the **publishable key** (step 6).

## 1. Create the Supabase project

1. Go to <https://supabase.com>, sign up, and click **New project**.
2. Name it `callisto`. Pick the region closest to most of your users.
3. Set a database password and save it in your password manager. You won't need it for these steps.
4. Wait about a minute for the project to start.

## 2. Create the database

1. In the left sidebar open **SQL Editor** and click **New query**.
2. Paste everything from [`setup.sql`](setup.sql) and click **Run**.
3. You should see "Success". Running it again later is safe.

If it complains that `pg_net` or `pg_cron` is not available, open **Database → Extensions**, turn both on, and run the script again.

## 3. Create a GitHub sign-in app

1. In Supabase open **Authentication → Sign In / Providers → GitHub** and copy the **Callback URL** shown there.
   It looks like `https://<your-project>.supabase.co/auth/v1/callback`.
2. On GitHub open <https://github.com/settings/developers> → **OAuth Apps** → **New OAuth App**:
   - **Application name:** `Callisto`
   - **Homepage URL:** `https://asilbek-glitch.github.io/callisto/`
   - **Authorization callback URL:** the Callback URL from step 3.1
3. Click **Register application**, then **Generate a new client secret**.

## 4. Turn on GitHub sign-in in Supabase

Back in **Authentication → Sign In / Providers → GitHub**:

1. Switch it on.
2. Paste the **Client ID** and **Client secret** from GitHub.
3. Click **Save**. The secret stays in Supabase.

## 5. Tell Supabase where the site lives

Open **Authentication → URL Configuration**:

- **Site URL:** `https://asilbek-glitch.github.io/callisto/`
- **Redirect URLs:** add `https://asilbek-glitch.github.io/callisto/`
  (and `http://localhost:5173/` if you run the app on your computer)

Without this, GitHub sign-in sends people to the wrong page.

## 6. Connect the site

Open **Project Settings → API Keys** (or the **Connect** button at the top) and copy:

- the **Project URL**, like `https://abcdefgh.supabase.co`
- the **publishable key**, starting with `sb_publishable_` (older projects call it the **anon public** key)

Then either:

- send both to whoever maintains the code, to put in `src/config.js`, or
- on GitHub open the repository → **Settings → Secrets and variables → Actions → Variables** and add
  `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`, then re-run the latest deploy in the **Actions** tab.

## 7. Optional: a GitHub token for star counts

Without a token, GitHub allows the server about 60 star lookups an hour, and that limit is shared with
other Supabase projects on the same network, so lookups may sometimes fail and be retried later.
With a token the limit is 5,000 an hour.

1. Create a token at <https://github.com/settings/personal-access-tokens/new>:
   **Repository access:** "Public repositories (read-only)", no other permissions, any expiry you like.
2. In Supabase **SQL Editor**, run (with your token in place of the dots):

   ```sql
   select vault.create_secret('github_pat_...', 'github_token');
   ```

## Looking after the map

- **Take a pin down:** **Table Editor → projects**, find the row, set `hidden` to `true`.
- **Reports:** **Table Editor → reported_projects** lists reported projects, most reported first, with reasons and notes.
  Five reports from different people hide a project automatically; set `hidden` back to `false` in **projects** to restore it.
  The raw reports are in the **reports** table. Supabase does not notify you, so check it now and then.
- **Failed adds:** **Table Editor → add_failures** lists every time a signed-in person tried to add a project and it didn't work: their GitHub login, the link, the error they saw and when (at most 30 a day per person).
  It can't record people who aren't signed in, or whose browser can't reach Supabase at all (blocked network, ad blocker).
- **Free plan pause:** free Supabase projects pause after about a week without activity.
  Open the dashboard and click **Restore** if the map stops loading.
