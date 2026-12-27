# They think you're the sun

A tiny civilisation lives on this page. Your cursor is its sun.

### [▶ Play it in your browser](https://siteshnaik.github.io/idk/)

[![A lit village of red-roofed houses and small villagers on a dark island](docs/images/island.jpg)](https://siteshnaik.github.io/idk/)

The island starts in the dark. Move your light over it and grass rises, people come out, and towns and roads grow where you linger. They notice how you move, write it down, and build a religion around it.

Stay for about two and a half minutes. Then come back another day.

## How to play

| | Move the sun |
|---|---|
| **Mouse** | Move the cursor |
| **Touch** | Drag a finger |
| **Keyboard** | Arrow keys or WASD, with Shift to go faster |

Try lingering in one place, leaving them in the dark, going in circles, or rushing about. Sound starts off; turn it on with the button in the top right corner.

Your island is saved in your own browser. There are no accounts or trackers.

## Run it locally

You need [Node.js](https://nodejs.org) and npm.

```bash
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm test` | Runs the unit tests |
| `npm run build` | Type-checks and builds the site into `dist/` |
| `npm run preview` | Serves the finished build |

## How it's made

Built with [Three.js](https://threejs.org), TypeScript and Vite. The sound is synthesised in the browser, and there are no downloaded models or audio files.

- `src/sim`: the civilisation, which runs without any graphics
- `src/render`: the island, buildings and light
- `src/people`: villagers, lanterns, monument and camera
- `src/audio`, `src/io`, `src/ui`: sound, controls, saving and on-screen text

It supports reduced motion, and falls back to a 2D version in browsers without WebGL2.

The live site is served from the `gh-pages` branch, which holds the contents of `dist/`.
