// Vitest setup file required by `vitest.config.ts`.
// Upstream keeps its `tests/` folder out of the repository (see `.gitignore`), so this file is force-added.

// jsdom has no `matchMedia`, and `src/util/browser/windowEnvironment.ts` calls it on import
window.matchMedia = (query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
}) as unknown as MediaQueryList;
