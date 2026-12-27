# Progress

## Done
- The whole experience: living island, growing roads and towns, lantern reveal, sound, return visits.
- Mouse, touch and keyboard; reduced motion; a 2D version when WebGL2 is missing.
- Code review: five findings fixed. Design review: all eight suggestions applied.
- Online at https://siteshnaik.github.io/idk/ (GitHub Pages, `gh-pages` branch). README written.

## Check it
- `npm install`, then `npm run dev` to play.
- `npm test` for the unit tests, `npm run build` for the production site in `dist/`.
- `node scripts/accept.mjs <url>` plays a served build like a visitor (about four minutes).
- `node scripts/single.mjs out.html` packs the build into one file.

## Not verified
- Frame rate on real phones and graphics cards (tests ran on software rendering).
- How the sound feels; levels were measured, nobody has listened.
- Safari and Firefox.

## Needs the owner
- Approve the Playwright and Context7 MCP servers once, if wanted.
- After code changes, rebuild and copy `dist/` to the `gh-pages` branch; it does not update by itself.
