# Earthshine

A realistic 3D Earth where open-source projects glow at the place they were made.
Click a glow to see the project, shine it, and open its repository.

![Globe](docs/screenshot-globe.png)

## Run it

```bash
npm install
npm run dev
```

## What v1 does

- Realistic Earth: NASA day and night textures, live day/night line computed from the current time, clouds, ocean glint and atmosphere.
- Glowing pins coloured by language, with hover tooltip, click for a project card, and a "Surprise me" fly-to.
- Credibility: each project's glow size, brightness and light beam grow with its GitHub/GitLab stars and its shines (likes), on a log scale. Tiers: New, Rising, Notable, Landmark. Landmarks get a gold ring, and the top 12 projects get a name tag.
- "Add your project": paste a GitHub or GitLab link (details fetched from their public APIs) or any other URL (name and description typed by hand). Then use the browser's location or click on the globe. Coordinates are rounded to about 10 km.

## Known limits of v1

- **Projects are stored in the visitor's browser only (localStorage).** Other people can't see them yet. A shared backend is the next step (see `src/store.js`).
- No GitHub login: anyone could add anyone's repository. Ownership checks need GitHub OAuth, which needs a backend.
- Unauthenticated GitHub API calls are limited to 60 per hour per IP.
- Shines are one per browser and stored locally, so they can't be trusted until there is a backend with login.

## Credits

Earth, night-lights, cloud and star textures: NASA Blue Marble / Black Marble (public domain), via the
[three-globe](https://github.com/vasturiano/three-globe) examples.
