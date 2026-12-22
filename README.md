# bb-plugin-breather

Notices when you keep checking agent threads that don't need you yet, and
suggests a short desk break (breathing, eye rest, stretches, desk exercises
with rep counts) while they work. It ends the break as soon as a thread needs
you.

## Status: Phase 1, observe only

Breather records how you move between threads, but it doesn't suggest breaks
yet. It stores thread ids, titles, statuses and timestamps, never message
content.

- `app.tsx` → `src/app/Tracker.tsx`: an invisible `experimental_appOverlay`
  in every bb window. It reports the focused thread (the focused split pane,
  otherwise the route, settled for 250 ms), whether the window is in front,
  throttled input, and the live thread list.
- `server.ts`: turns those reports into **visits** stored in SQLite, each
  classified as skim, peek, productive, attention, dwell or unknown. It also
  records turn durations from `thread.active` → `experimental_thread.settled`.
  After a reload it asks open windows for a snapshot.
- `src/core/`: pure logic (classification, loop score, turn prediction, quiet
  window, status and stats), unit-tested with `node --test`.

```sh
bb plugin install .
bb breather status            # loop score, watched threads, quiet window
bb breather stats [--week]    # today or the last 7 days
bb breather visits --limit 50
bb breather forget --yes      # delete all history
```

The setting `retainDays` (default 30) controls how long history is kept. Agents
learn the commands from `skills/breather/SKILL.md`.

## Development

```sh
npm install
npm test            # unit tests (node --test, TypeScript stripped natively)
npm run typecheck
npm run build       # bb plugin build
bb plugin dev       # rebuild and reload on save
```

The design, roadmap and probe findings are in [PLAN.md](PLAN.md).

## UI components

`components/ui/` is vendored source you own (the shadcn model): edit the
files freely — they never update out from under you. Add more from the BB
component registry (the full shadcn set, version-matched to your BB install
via the pinned ref in `components.json`):

```
npx shadcn add @bb/select @bb/table
```

Run `npm install` once before `bb plugin build` — the vendored components'
npm deps bundle into your dist. React, and BB-shimmed packages like the
radix portal primitives and `sonner` (`import { toast } from "sonner"`
reaches BB's own toaster), are provided by the BB app at runtime and never
bundled. Every shimmed package is declared in `devDependencies` at the
host's version so those imports typecheck; keep them there (never in
`dependencies`, which would bundle a second copy), and `bb plugin types`
repins declared packages alongside the SDK; unused packages may be removed. Ship `dist/` (npm tarball or committed for
git installs) so people installing your plugin never need npm.

## Manifest

`package.json` is the plugin manifest. Notable fields:

- `bb.server` — backend entry (required).
- `bb.app` — frontend entry. Delete it, `app.tsx`, `components/`,
  `hooks/`, and `lib/` for a headless plugin.
- `bb.skills` — skill roots; omitted here, so BB reads `skills/`. Each
  directory with a `SKILL.md` is one skill, named after the directory.
- `bb.name` and `bb.description` — required human-facing identity.
- `keywords` and `bbMarketplace` — the public marketplace listing; see
  [Publish](#publish). BB ignores both when it loads the plugin.
- `bb.branding` — required; declare `icon` as a BB icon name or a
  plugin-relative compact SVG, or declare `logo.light` (with optional
  `logo.dark`). Logo assets must be relative `.svg`, `.png`, or
  `.webp` files.
- `engines.bb` — supported bb app version range.
- `engines.bbPluginSdk` — the lowest plugin SDK you need (scaffold:
  `>=0.6.255`). BB reads this as a floor, not a ceiling: a later
  SDK in the same major still loads your plugin.
- `dependencies` — every package your source imports that BB does not provide.
  `bb plugin build` inlines them into `dist/`, and git installs resolve this
  list alone, so a build-required package here rather than in
  `devDependencies` is what keeps your plugin installable. `devDependencies`
  is for types and tooling only (BB shims React, the portal primitives, and
  `@get-bb/plugin-sdk` at runtime — never bundle them).

Run `bb plugin build` before publishing git/npm installs. It writes
`dist/server.js` + `server.meta.json` and `app.js` / `app.css` /
`app.meta.json`. Each `*.meta.json` stamps SDK major/version,
`artifactFormatVersion`, `pluginId`, `pluginVersion`, and
`builtWith` so managed installs can verify the artifacts. `app.meta.json`
also lists `runtimeSlots`, the shimmed host modules the bundle imports.

## Store listing

Two texts describe the plugin in the store. `bb.description` in package.json
is the one-sentence hook on every browse card and the lead paragraph on the
detail page; keep it under about 140 characters. `PLUGIN_OVERVIEW.md` is the
same claim at length, shown in an Overview section under that paragraph.
Rewrite the scaffold's copy for your plugin, and update it whenever
`bb.description` changes, so the two never disagree.

The public marketplace reads this file from your release. Keep it under 4000
characters (aim for 700 to 1800) and use headings, paragraphs, emphasis, code,
blockquotes, lists, thematic breaks, and absolute https links only — raw HTML,
images, tables, footnotes, and task lists are rejected. Do not open with a
`#` title or repeat `bb.description` verbatim; the page shows both
directly above.

## Publish

Listing on the public marketplace is self-service, and listings are not
reviewed by BB:

1. Set `bbMarketplace.category` in package.json to a marketplace category
   (`bb plugin publish --check` lists them). It is optional but
   recommended: without one, people browsing by category miss the plugin.
   Optionally add
   `secondaryCategories` (up to 3) and `screenshots` (up to 6 relative
   PNG, JPEG, or WebP paths, at least 1200 px wide and at most 2 MiB each).
   Other `keywords` become search tags.
2. Run `bb plugin publish --check`. It checks everything the marketplace
   checks and prints the exact next steps. It never pushes or publishes.
3. GitHub: give the public repository the `bb-plugin` topic, then push a
   release tag such as `v0.1.0` (the `v` is required). npm: keep
   `bb-plugin` in `keywords` and run `npm publish`.

The listing appears within about 30 minutes. To update it, release a new
version the same way.

## Install

From this directory (`bb plugin new` already ran the install; a fresh clone
needs it):

```
npm install
bb plugin install .
```

After editing sources, reload:

```
bb plugin reload breather
```

Or let `bb plugin dev` rebuild and reload on every save.

## Configure

```
bb plugin config breather
bb plugin config breather set showDone false
bb plugin reload breather
```

## Types & API reference

The plugin API ships as the npm package `@get-bb/plugin-sdk`, pinned to an
exact version in `devDependencies` (`0.6.255` — the SDK of the BB
that scaffolded this plugin). After `npm install`, the full surface is on disk
at:

```
node_modules/@get-bb/plugin-sdk/bundled-types/bb-plugin-sdk.d.ts      # backend
node_modules/@get-bb/plugin-sdk/bundled-types/bb-plugin-sdk-app.d.ts  # frontend
```

Your editor and `tsc` resolve `@get-bb/plugin-sdk` there through ordinary node
resolution — no path mapping. These are readable declarations: open them for an
exact signature.

The SDK surface grows with every BB release, so the pin has to track the BB you
actually run:

```
bb plugin types          # sync this plugin's SDK surface to the running BB
bb plugin types --check  # CI: fail when it does not match
```

Ask BB to write plugins for you: the `bb-plugin-authoring` skill documents
the whole surface with examples.

Confused by the API, or need something the types don't explain? Clone the BB
repo and read the source: <https://github.com/get-bb/bb>.
