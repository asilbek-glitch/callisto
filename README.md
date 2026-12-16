# Callisto

A realistic 3D Earth where open-source projects glow at the place they were made.
Click a glow to see the project, shine it, and open its repository.

![Callisto globe, realistic style](docs/screenshot-globe.jpg)

![Callisto globe, countries style](docs/screenshot-countries.jpg)

## Run it

```bash
npm install
npm run dev
```

## What v1 does

- Realistic Earth: NASA day and night textures, live day/night line computed from the current time, clouds, ocean glint and atmosphere.
- Glowing pins coloured by language, with hover tooltip, click for a project card, and a "Surprise me" fly-to.
- Map styles (gear icon): Realistic, Borders (satellite plus country lines) and Countries (each country in its own colour). Country names appear as you zoom in, and project cards show which country a pin is in.
- Crowded places: pins that would overlap on screen are grouped into one glow with a count. Clicking a group zooms in until it splits; if the projects share the exact same spot, it lists them instead. Pins are drawn in batches, so thousands of projects stay smooth.
- One pin per project: adding a repository that is already on the map is blocked, with a link to the existing pin.
- Credibility: each project's glow size, brightness and light beam grow with its GitHub/GitLab stars and its shines (likes), on a log scale. Tiers: New, Rising, Notable, Landmark. Landmarks get a gold ring, and the top 12 projects get a name tag.
- "Add your project": paste a GitHub or GitLab link (details fetched from their public APIs) or any other URL (name and description typed by hand). Then use the browser's location or click on the globe. Coordinates are rounded to about 10 km.

## Shared map (Supabase)

With Supabase connected, everyone sees the same map: people sign in with GitHub to add their own repositories (up to 10 each) and shine others' projects (once each, never their own). Stars are fetched by the server, and new pins appear live. Setup: [supabase/README.md](supabase/README.md). Without it, the app runs in browser-only mode.

## Known limits

- In browser-only mode (Supabase not connected), projects and shines are saved in that browser only.
- Locations are self-reported: the app can't verify where someone really is.
- On the shared map, for now, people can only add GitHub repositories they own (checked against their GitHub sign-in on the server). Organization repositories, GitLab and other links are not accepted there yet; browser-only mode still takes them.

## Credits

Earth, night-lights, cloud and star textures: NASA Blue Marble / Black Marble (public domain), via the
[three-globe](https://github.com/vasturiano/three-globe) examples.
Country borders: [Natural Earth](https://www.naturalearthdata.com/) 1:50m (public domain), via [world-atlas](https://github.com/topojson/world-atlas).
