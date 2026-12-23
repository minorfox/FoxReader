# FoxReader Repository Guidelines

## Engineering Invariants

- **NodeNext ESM**: All relative imports in `src/main/*.ts` and `src/preload/*.ts` must keep explicit `.js` extensions.
- **Windows PowerShell 5.1**: Avoid `&&` / `||` command chaining (use `;` with `$LASTEXITCODE` checks) and invoke `npm.cmd` in Windows PowerShell scripts.
- **Branching**: Integrate development changes on `dev` and merge into `main` when cutting a release (see [CONTRIBUTING.md](./CONTRIBUTING.md)).

## Pre-Release Verification Checklist

- Before committing or tagging any release, verify all static checks, unit tests, and production builds pass:
  - `npm run typecheck`
  - `npm run test:selection`
  - `npm run test:metadata`
  - `npm run test:updater`
  - `npm run test:db`
  - `npm run test:connector`
  - `npm run test:open-file`
  - `npm run test:llm`
  - `npm run test:markdown`
  - `npm run test:zoom`
  - `npm run build`
- When running local Electron smoke or E2E verification, always pass an isolated temporary `--user-data-dir` and `APPDATA` directory so real user libraries (`FoxReaderData`) are never modified, and verify zero renderer console errors or unhandled rejections.
