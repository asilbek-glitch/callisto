# Callisto

A realistic 3D Earth where the people who build open-source projects glow at the place they work from.
Click a glow to see that person's projects, shine them, and open their repositories.

![Callisto globe, realistic style](docs/screenshot-globe.jpg)

![Callisto globe, countries style](docs/screenshot-countries.jpg)

## Run it

```bash
npm install
npm run dev
```

## What v1 does

- Realistic Earth: NASA day and night textures, live day/night line computed from the current time, clouds, ocean glint and atmosphere.
- One light per person, not per project. It sits where they added their newest project. Clicking it lists their projects: the top project (most stars and shines) first, then the rest by GitHub stars. Each project opens on GitHub. There is also a "Surprise me" fly-to.
- Map styles (gear icon): Realistic, Borders (satellite plus country lines) and Countries (each country in its own colour). Country names appear as you zoom in, and a person's panel shows which country they are in.
- Crowded places: lights that would overlap on screen are grouped into one glow with a count. Clicking a group zooms in until it splits; if the people share the exact same spot, it lists them instead. Pins are drawn in batches, so thousands of projects stay smooth.
- One pin per project: adding a repository that is already on the map is blocked, with a link to the existing pin.
- Credibility: each project's tier grows with its GitHub/GitLab stars and its shines (likes), on a log scale. Tiers: New, Rising, Notable, Landmark. A person's light is as big and bright as their top project; Landmarks get a gold ring, and the top 12 people get a name tag.
- Countries: a list of every country with lights (people and projects per country), and a flat map of one country on its own with its people ranked beside it. Crowded cities split apart as you zoom in. A person's country name in their panel opens it too.
- Report: signed-in people can report a project (spam, offensive, not theirs, other). Five reports from different people hide it until it is reviewed.
- Failed adds by signed-in people are recorded privately (`add_failures` table) so the owner can see why someone couldn't add a project.
- First visit: a short "What is this?" card; click the Callisto name to see it again.
- Explore: scroll through projects one at a time, like a video feed, with GitHub's preview image, a short pitch written by the owner (up to 200 characters, editable later), Shine, Open on GitHub and Show on globe. Order: each person's top project first, with every fourth card the newest project not shown yet. The Explore button only appears once 50 people are on the map; add `?preview-feed` to the address to see it earlier.
- "Add your project": paste a GitHub or GitLab link (details fetched from their public APIs) or any other URL (name and description typed by hand). Signed-in people can tap one of their own public repositories instead of pasting. Location comes from the browser; if that's blocked (or in in-app browsers like Telegram's), the approximate area from the internet connection is used (get.geojs.io, then ipapi.co). There is no free choice of spot on the globe. Coordinates are rounded to about 10 km.
- After signing in with GitHub, someone without a light is taken straight to the add form.

## Shared map (Supabase)

With Supabase connected, everyone sees the same map: people sign in with GitHub to add their own repositories (up to 10 each) and shine others' projects (once each, never their own). Stars are fetched by the server, and new pins appear live. Setup: [supabase/README.md](supabase/README.md). Without it, the app runs in browser-only mode.

## Known limits

- In browser-only mode (Supabase not connected), projects and shines are saved in that browser only.
- Locations aren't verified: a VPN or a faked browser location still moves a light. Removing the globe picker only makes it harder.
- On the shared map, for now, people can only add GitHub repositories they own (checked against their GitHub sign-in on the server). Organization repositories, GitLab and other links are not accepted there yet; browser-only mode still takes them.

## Credits

Earth, night-lights, cloud and star textures: NASA Blue Marble / Black Marble (public domain), via the
[three-globe](https://github.com/vasturiano/three-globe) examples.
Country borders: [Natural Earth](https://www.naturalearthdata.com/) 1:50m (public domain), via [world-atlas](https://github.com/topojson/world-atlas).
