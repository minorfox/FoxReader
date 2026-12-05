# FoxReader Workspace Guidelines

## Mandatory Tiered Pre-Release QA Gate (分级发布前验收门禁与主动流程提醒)

Whenever the user asks to publish/release a new version (or whenever ready to push a release after implementing features or fixes), the main agent **MUST execute the release QA gate BEFORE committing, tagging, or pushing to GitHub**, and **proactively remind the user** of any required manual/PM step before tagging:

### 1. Small / Patch Releases (`vX.Y.Z` — Bug Fixes & Minor Refinements)
1. **Spawn Independent GM QA Subagent (`gm-qa-tester`)**:
   - Define (if not already defined in the session) and invoke `gm-qa-tester` (`EnableWriteTools: true`) **before** committing or tagging.
   - **Anti-Confirmation-Bias Requirement**: Pass the user's original problem/requirement description and the list of modified files — do **NOT** dictate a narrow pass-only checklist. Require `gm-qa-tester` to inspect `git diff` independently and design its own positive, negative, boundary, and adversarial regression cases.
2. **Required Local Verification by GM QA Agent**:
   - Run `npm.cmd run typecheck`, all unit suites (`test:selection`, `test:metadata`, `test:updater`, `test:db`, `test:connector`, `test:open-file`, `test:llm`), and `npm.cmd run build`.
   - Launch the real built Electron app (`node_modules/electron/dist/electron.exe .`) using an **isolated temporary `--user-data-dir` and `APPDATA`** (never touching the user's real `%APPDATA%\foxreader` or OneDrive `FoxReaderData`) with `--remote-debugging-port=<port>`, attach via Chrome DevTools Protocol (CDP), audit `console.error` / `pageerror` / `unhandledrejection`, interactively test the changed UI & IPC workflows in the live DOM, terminate the spawned Electron process, and clean up temporary directories/scripts.
   - Return a structured **GM QA Test Report** (`VERDICT: PASS` or `VERDICT: FAIL`, Scope Tested, Automated Suite Results, Live Electron E2E Checks, Console/IPC Error Audit, Defects Found, Remaining OS/Manual Notes).
3. **Gate Verdict**:
   - If `VERDICT: FAIL`: fix all reported defects and re-run `gm-qa-tester` until `VERDICT: PASS`.
   - If `VERDICT: PASS`: proceed directly to version bump (`package.json`, `package-lock.json`, `CHANGELOG.md`, `README.md`), commit on `dev`, fast-forward merge into `main`, tag `vX.Y.Z`, push `dev`, `main`, and `vX.Y.Z` via proxy `http://127.0.0.1:10801`, and present the GM QA Test Report alongside the official release link.

### 2. Major / Minor Feature Releases (`vX.Y.0` — New Major Features, SQLite Schema Changes, or Core UI/Architecture Changes)
1. First execute `gm-qa-tester` locally using the exact steps above until `VERDICT: PASS`.
2. **Mandatory PM Acceptance Pause**: Do **NOT** bump, tag, or push the release immediately. Present the GM QA Test Report and **proactively remind the user** to switch to the project's independent **PM conversation** to review `git diff` against `docs/PRD.md` and run product/QA acceptance. Wait for the user's explicit sign-off after PM review before tagging and pushing to GitHub.

### 3. Human Release-Build & UX Sign-Off (用户正式版与体验兜底)
- Once the release build finishes on GitHub Actions, the user performs final acceptance on the official installers (Windows/macOS packaging, cross-device OneDrive sync, and subjective UX polish).

## Project Engineering Invariants

- **Shell**: Windows PowerShell 5.1 does not support `&&` or `||`; chain commands with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE };` and invoke `npm.cmd`.
- **Network Proxy**: Route external `git`, `curl`, and `gh` commands through `http://127.0.0.1:10801` (never proxy `localhost`, `127.0.0.1`, or `::1`).
- **NodeNext ESM**: All relative imports in `src/main/*.ts` and `src/preload/*.ts` must keep explicit `.js` extensions.
