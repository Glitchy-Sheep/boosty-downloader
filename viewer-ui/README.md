# Library viewer frontend

The Python `view` command serves a local React application. It needs no Boosty credentials or network connection. The [viewer guide](../docs/concepts/viewer.md) describes the user flow. See the [API contract](../docs/development/07-viewer-api.md) for filters, record paths and mutation semantics.

## Run a local example

Use Node 24 from [`.nvmrc`](../.nvmrc), uv and Task. From the repository root, build a synthetic library in a dedicated directory and launch the production viewer on loopback.

```sh
task ui:build
uv run python scripts/sample_library.py --out .sample/library --posts 240 --seed 7
BOOSTY_VIEWER_OPEN_LOG="$PWD/.sample/open.jsonl" uv run python -m boosty_downloader.main view -o .sample/library --port 8314 --no-open
```

Open [the viewer](http://127.0.0.1:8314/) to inspect the packaged application. The log setting records desktop actions without starting native applications. In a second terminal, `task ui:dev` starts [Vite](http://127.0.0.1:5174/) with live updates and a proxy to the same API. Both versions use the same local marks. See [development tools](../docs/development/01-dev-tools.md) to change the backend port or install test browsers.

To exercise a component in context, open Pixel Forge, choose two media types and two tags, then change tabs and come back. Check the counts, address, scroll position and control focus. Try a search with no results at 390 px, light and dark themes, keyboard-only navigation and reduced motion. For an isolated regression, render the same component with just the providers it needs in its adjacent unit test. The browser suite uses separate disposable libraries.

## Where code belongs

| Directory under `src/` | Responsibility |
| --- | --- |
| `app/` | Compose routes, query providers, header, author picker, help and retained panes. The author route loads on demand. |
| `features/authors/` | Author cards, artwork, sizes and storage breakdown. |
| `features/filters/` | Translate the generic choice controls into post and media filters, counts and sort order. |
| `features/timeline/` | Sidebar, virtual post rows, month navigation, selection and bulk commands. |
| `features/posts/` | Reading pane, body, search hits, saved post links and attachments. |
| `features/media/` | Gallery, virtual lists, media filters in the address, fullscreen navigation and focus return. |
| `features/preview/` | Photo and video dialog shared by the reader and gallery. |
| `features/files/` | File action menus, clipboard fallback, local paths and file type indicators. |
| `features/player/` | Persistent audio element, queue and player controls. |
| `library/` | Shared domain models, requests and query keys, marks, playback persistence, opener state and library-specific UI. |
| `ui-kit/` | Reusable controls, theme tokens, local artwork and font, focus helpers and layout hooks. |
| `test/` | Test setup, fixtures and provider wrappers. |

Use `@/` to import from `src/`. A feature exposes its public surface through its own `index.ts`. Import another feature with `import { AuthorAvatar } from '@/features/authors'`. Within a feature, import the defining file directly. Prefer a named prop or callback over a dependency in the opposite direction.

Put data transformations with their owner in `model/`. Keep network calls, React state, DOM access and timers outside that directory. Components that know about a post or a saved media item belong to a feature or `library/ui/`. Use `ui-kit/` for controls that work without knowledge of the archive. For example, `ChoiceMenu` receives labels, counts and selections. `FilterGroups` supplies those values and owns requests.

Use the API models in `src/library/model/api.gen.ts`. Change the Python definitions and run `task ui:types` to regenerate the file. Keep IDs opaque and encode path segments once. Preserve filter keys when clearing unrelated fields. Components use the shared mark and playback operations so a failure can roll back all views of the same post.

## Interface conventions

- Define reusable colors and type in `ui-kit/tokens.css`. Use the semantic tokens for focus, selected, muted, unread, warning and favorite states. Keep component styles beside their feature. Register styles through `src/index.css` or the owning stylesheet.
- Use native links for navigation, buttons for commands, meaningful accessible names and a visible focus indicator. Keep nested menus, dialogs and text fields in charge of their keys. Return focus to a surviving control after a filter or write removes a row.
- Hidden panes can retain layout and playback position. Keep them inert, close their portals and avoid starting queries or handling shortcuts while inactive.
- Test long filenames, Cyrillic text, empty data, slow responses and the narrowest supported widths. Check pointer, touch and keyboard behavior in a real browser. The packaged viewer must work with external requests blocked.
- Bundle assets locally. The Inter variable font ships with its [license](public/assets/inter-license.txt). Vite emits the imported logo and font under `/assets/`. The Python package includes the production build and compressed JavaScript and CSS.

## Quality checks

Run Task commands from the repository root or npm commands inside `viewer-ui/`.

| Task | npm equivalent | Scope |
| --- | --- | --- |
| `task ui:format` | `npm run format` | Apply Oxfmt, including import order |
| `task ui:format:check` | `npm run format:check` | Verify formatting without editing |
| `task ui:typecheck` | `npm run typecheck` | Application, tools and browser tests |
| `task ui:lint` | `npm run lint` | Type-aware Oxlint, hooks, accessibility and test hygiene |
| `task ui:architecture` | `npm run check:architecture` | Check application source dependencies |
| `task ui:test` | `npm test` | Vitest, optionally one file with `task ui:test -- src/features/media/media-screen.test.tsx` |
| `task ui:coverage` | `npm run test:coverage` | Uncovered statement, branch, line and function budgets |
| `task ui:check` | `npm run check` | Read-only checks, script tests and unit coverage |
| `task ui:build` | `npm run build` | TypeScript, Vite and compressed assets |
| `task ui:e2e` | `npm run e2e` after building | Chromium and Firefox against the Python server |

Oxfmt uses two spaces, LF, single quotes and no semicolons. Oxlint treats warnings and unused suppressions as failures. Keep functions below the configured complexity and nesting limits. Test pure logic with Vitest and check the production DOM, native playback, history and actual scroll geometry with Playwright. Keep the existing coverage budgets or tighten them.

[`scripts/check-architecture.ts`](scripts/check-architecture.ts) uses the pinned TypeScript project. Its negative fixtures run in `npm run test:scripts`. Treat changes to the TypeScript compiler or project layout as changes to this check.

| Rule | What the check rejects |
| --- | --- |
| A1 | Model imports of presentation or external runtime dependencies, and common I/O identifiers in model code |
| A2 | Unknown source locations, untracked local modules, production imports from tests, or imports in the wrong direction between the kit, library, features and app |
| A3 | Cross-feature imports that bypass the public entry, computed dynamic imports and CommonJS `require` |
| A4 | Cycles between modules or features |
| N1 | Vague names such as `utils`, `common`, `misc` or `helpers` |
| N2 | Production modules unreachable from `main.tsx` |
| N3 | Unused exports, with exceptions for generated contracts and wildcard consumers |

Reviewers still check ownership, names, UI behavior and side effects. The dependency check uses resolved TypeScript imports, including type-only dependencies. It cannot prove purity through aliases, inspect CSS relationships or determine which members a wildcard consumer uses. Tests can import internals. Run `task ci` for the Python checks and distribution build, then `task ui:e2e` for the browsers.
