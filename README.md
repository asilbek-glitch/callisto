# Terra

A realistic 3D Earth where open-source projects glow at the place they were made.
Click a glow to see the project and open its repository.

![Globe](docs/screenshot-globe.png)

## Run it

```bash
npm install
npm run dev
```

## What v1 does

- Realistic Earth: NASA day and night textures, live day/night line computed from the current time, clouds, ocean glint and atmosphere.
- Glowing pins coloured by language, with hover tooltip, click for a project card, and a "Surprise me" fly-to.
- "Add your project": paste a GitHub or GitLab link (details fetched from their public APIs) or any other URL (name and description typed by hand). Then use the browser's location or click on the globe. Coordinates are rounded to about 10 km.

## Known limits of v1

- **Projects are stored in the visitor's browser only (localStorage).** Other people can't see them yet. A shared backend is the next step (see `src/store.js`).
- No GitHub login: anyone could add anyone's repository. Ownership checks need GitHub OAuth, which needs a backend.
- Unauthenticated GitHub API calls are limited to 60 per hour per IP.
- The 10 demo pins are real projects placed at the city where each one started. They are labelled "Demo pin".

## Credits

Earth, night-lights, cloud and star textures: NASA Blue Marble / Black Marble (public domain), via the
[three-globe](https://github.com/vasturiano/three-globe) examples.
