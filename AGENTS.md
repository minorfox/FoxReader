# FoxReader Workspace Guidelines

## Mandatory Pre-Release GM QA Gate (发布前强制 GM Agent 验收门禁)

Whenever the user asks to publish/release a new version (or whenever ready to push a release after fixing bugs or adding features), the main agent **MUST execute the GM QA Gate BEFORE committing, tagging, or pushing to GitHub** (intercept defects before GitHub Actions builds official release installers):

1. **Spawn Independent GM QA Agent (`gm-qa-tester`)**
   - Define (if not already defined in the session) and invoke a `gm-qa-tester` subagent with `EnableWriteTools: true`.
   - Pass the exact list of modified files, functional changes, and targeted regression scenarios in its task prompt.
2. **Required Local Verification by GM QA Agent**
   - **Static & Unit Suites**: Run `npm.cmd run typecheck`, all unit suites (`test:selection`, `test:metadata`, `test:updater`, `test:db`, `test:connector`, `test:open-file`, `test:llm`), and `npm.cmd run build`.
   - **Real Local Electron E2E Smoke Test**: Launch the built Electron app (`node_modules/electron/dist/electron.exe .`) using an **isolated temporary `--user-data-dir` and `APPDATA`** (never touching the user's real `%APPDATA%\foxreader` or OneDrive `FoxReaderData`) with `--remote-debugging-port=<port>`, attach via Chrome DevTools Protocol (CDP), audit `console.error` / `pageerror` / `unhandledrejection`, interactively test the changed UI & IPC workflows in the live DOM, terminate the spawned Electron process, and clean up temporary directories.
3. **Structured Test Report & Gate Verdict**
   - The GM QA Agent must return a structured **GM QA Test Report** covering: `VERDICT: PASS` or `VERDICT: FAIL`, Scope Tested, Automated Suite Results, Live Electron E2E Checks, Console/IPC Error Audit, Defects Found, and Remaining OS/Manual Notes.
   - If `VERDICT: FAIL`: fix all reported defects and re-run the GM QA Agent until `VERDICT: PASS`.
   - Once `VERDICT: PASS`: proceed directly to version bump (`package.json`, `package-lock.json`, `CHANGELOG.md`, `README.md`), commit on `dev`, fast-forward merge into `main`, tag `vX.Y.Z`, push `dev`, `main`, and `vX.Y.Z` via proxy `http://127.0.0.1:10801`, and present the GM QA Test Report alongside the official release status so the user can directly verify the official release build.

## Project Engineering Invariants

- **Shell**: Windows PowerShell 5.1 does not support `&&` or `||`; chain commands with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE };` and invoke `npm.cmd`.
- **Network Proxy**: Route external `git`, `curl`, and `gh` commands through `http://127.0.0.1:10801` (never proxy `localhost`, `127.0.0.1`, or `::1`).
- **NodeNext ESM**: All relative imports in `src/main/*.ts` and `src/preload/*.ts` must keep explicit `.js` extensions.
