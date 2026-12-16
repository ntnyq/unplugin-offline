# Repository Guidelines

## Rules

When adding or modifying source code or dotenv files, follow the [comment guidelines](.agents/rules/comments.md) and use the global `$add-comments` skill.

Run type-check scripts and TypeScript compiler commands directly. Preserve their original output and exit status.

## Project Structure

The repository root contains the published `unplugin-offline` package. Keep public entry points in `src/` and shared types in `src/types.ts`. Put bundler integration code in `src/adapters/`, manifest generation and verification in `src/core/`, and service worker logic in `src/sw/`.

The Vite app in `playground/` consumes the local build. Store static demo assets in `playground/public/`. Treat `dist/` and `playground/dist/` as generated output.

## Development Commands

Use Node.js 22.22.0 or later and the pnpm version pinned in `package.json`. Run commands from the repository root.

- `pnpm install` installs workspace dependencies.
- `pnpm build` compiles the package and type declarations with tsdown.
- `pnpm dev` rebuilds the package as files change.
- `pnpm play` builds the package and playground, then serves the demo at `/demo/`.
- `pnpm typecheck` checks TypeScript without emitting files.

## Coding Style

Write TypeScript ES modules. Use two spaces, single quotes, trailing commas, and no semicolons. Use camelCase for functions, PascalCase for types, and kebab-case for multiword filenames such as `verification-report.ts`.

Run `pnpm format` to apply Oxfmt. Run `pnpm format:check` and `pnpm lint` to check formatting and Oxlint rules.

## Testing

Run `pnpm test` to build the package and playground and run both Vitest projects. Run `pnpm test:unit` for unit and integration tests in `tests/unit/`. Use Vitest for all tests and assertions. Describe observable behavior in each `it` block. Add regression tests for bug fixes. CI sets no minimum coverage percentage.

For service worker changes, install browsers with `pnpm exec playwright install chromium firefox webkit`, then run `pnpm test:e2e`. The Vitest E2E project in `tests/e2e/*.test.ts` uses Playwright to exercise offline reloads, nested routes, and dynamic imports in Chromium.

## Commits and Pull Requests

Use a short English subject with a type prefix, following the initial commit (`chore: init commit`). For example, `fix: preserve nested routes offline`.

Target `main`. Describe the behavior change, link related issues, and list the checks you ran. For offline regressions, include the route and steps to reproduce after disconnecting.
