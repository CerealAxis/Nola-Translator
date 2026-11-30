# Nola Translator documentation

VitePress reads help pages and the six regional routes from `help-docs/`, and design system pages from `design-system/`. Route rewrites preserve the locale URLs and `/vis/` URLs. The documentation homepage uses the VitePress theme. The product website runs from the separate Nola-Website repository.

Run commands from the repository root after installing the root and `docs` dependencies:

```sh
npm run docs:dev
npm run docs:build
npm --prefix docs run demo:build
npm run docs:media
npm --prefix docs run typecheck
```

`npm --prefix docs run demo:build` builds the desktop UI demo into `artifacts/website-demo/` at the repository root. Copy that output to `public/demo/` in Nola-Website to update the website demo.

The demo imports the actual desktop pages, routes, dictionaries, and stores. `src/renderer/application.tsx` registers pages and navigation for the desktop and website. `media-src/demoBridge.ts` keeps interactions in memory, so there is no audio capture, engine, filesystem access, credential storage, or model transfer. `demoRuntime.ts` reads the real component catalogs with fictional installation state. Page navigation, transcript layout, appearance settings, notes, session controls, manual onboarding, and simulated model actions work with demonstration data. Interactive demos start idle; screenshot mode explicitly seeds a running session. Refresh resets the demo.

`media-src/Scene.tsx` places the real floating caption component and the extension's caption presentation in a video-player scene. Its video frame is from Blender Foundation's *Tears of Steel*, credited to Blender Foundation and reused under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The source frame is [documented on Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Tears_of_Steel_frame_05_6a.jpg). The frame is resized and cropped to fit the scene. The English caption uses the film subtitle at 00:00:23, and its translation is illustrative.

`npm run docs:media` renders the website posters and provenance manifest into `artifacts/website-media/screenshots/`. It also refreshes the six `docs/public/screenshots/<locale>/home.png` images that the root README files and product introductions share. Run `node docs/scripts/generate-screenshots.mjs --readme` for just the Simplified Chinese preview. The [guide capture notes](media-src/guide-screenshots.md) describe the separate Chinese tutorial captures.
