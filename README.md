# Partner Report Automation

Modular Playwright automation for downloading and validating reports from
partner dashboards.

Each partner owns only its authentication checks and dashboard workflow. The
shared runner handles browser setup, logging, downloads, file validation,
screenshots, traces, and optional funnel delivery.

## Supported partners

| Partner | Workflow | Command |
| --- | --- | --- |
| Datawrkzz | Month To Date analytics grouped by Sites | `npm.cmd run run:datawrkzz` |

## Requirements

- Node.js 20 or newer
- npm
- Chromium installed through Playwright

## Quick start

### 1. Install

```powershell
npm.cmd install
npx.cmd playwright install chromium
```

### 2. Configure

Create a local `.env` file:

```powershell
Copy-Item .env.example .env
```

Add your Datawrkzz credentials:

```dotenv
PARTNER=datawrkzz
HEADLESS=false

DATAWRKZZ_USERNAME=you@example.com
DATAWRKZZ_PASSWORD=your-password
```

The `.env` file is ignored by Git and must not be committed.

### 3. Run

```powershell
npm.cmd run run:datawrkzz
```

Because Datawrkzz requires 2FA, use `HEADLESS=false`. Enter the verification
code in the visible browser when prompted; the workflow resumes automatically.

## Commands

| Command | Description |
| --- | --- |
| `npm.cmd run run` | Run the partner selected by `PARTNER` |
| `npm.cmd run run:datawrkzz` | Run Datawrkzz explicitly |
| `npm.cmd run partners` | List discovered partner modules |
| `npm.cmd run check` | Run JavaScript syntax validation |

On macOS or Linux, use `npm`/`npx` instead of `npm.cmd`/`npx.cmd`.

## Configuration

All configuration is read from `.env`. Relative paths are resolved from the
project root.

| Variable | Default | Description |
| --- | --- | --- |
| `PARTNER` | `datawrkzz` | Partner used by the default `run` command |
| `HEADLESS` | `true` | Run Chromium without a visible window |
| `STEP_TIMEOUT_MS` | `30000` | Timeout for navigation and UI interactions |
| `REPORT_TIMEOUT_MS` | `600000` | Timeout for report generation |
| `DOWNLOAD_TIMEOUT_MS` | `600000` | Timeout for report downloads |
| `LOG_DIR` | `logs` | Logs and diagnostic artifacts |
| `DATAWRKZZ_USERNAME` | — | Datawrkzz login username |
| `DATAWRKZZ_PASSWORD` | — | Datawrkzz login password |
| `DATAWRKZZ_AUTH_TIMEOUT_MS` | `300000` | Time allowed for login and manual 2FA |
| `DATAWRKZZ_DOWNLOAD_DIR` | `downloads/datawrkzz/raw` | Datawrkzz report output directory |
| `FUNNEL_INBOX_DIR` | — | Optional destination for validated reports |

## Authentication

Every run uses a fresh, non-persistent browser context. The project does not
save cookies, local storage, Playwright storage state, or browser profiles.

The partner workflow follows this contract:

1. Check whether the dashboard is already authenticated.
2. If logged out, load partner credentials from `.env` and sign in.
3. If 2FA is required in headed mode, wait for manual completion.
4. Continue automatically after authentication succeeds.

When 2FA is required in headless mode, the run stops with a clear error instead
of attempting to bypass the verification step.

## Browser modes

| Setting | Behavior |
| --- | --- |
| `HEADLESS=false` | Visible, maximized, manually resizable Chromium window using `viewport: null` |
| `HEADLESS=true` | Invisible Chromium instance using a fixed `1920x1080` viewport |

After the dashboard opens, the runner resets zoom to 100%, records the page URL,
title and window dimensions, and captures a verification screenshot.

## Output and diagnostics

Reports are downloaded to:

```text
downloads/datawrkzz/raw/
```

The runner rejects empty downloads, HTML error pages, malformed CSV/TSV files,
and files without a valid XLS/XLSX signature.

Runtime evidence is stored under `logs/`:

- JSON-lines execution logs
- Dashboard verification screenshots
- Failure screenshots
- Playwright traces

If `FUNNEL_INBOX_DIR` is configured, validated reports are copied to that
directory atomically so downstream processes never read a partial file.

## Project structure

```text
src/
├── partners/              Partner discovery and workflows
│   ├── index.js
│   └── datawrkzz.js
├── browser-helpers.js     Resilient locator and click helpers
├── browser-session.js     Shared Chromium and viewport configuration
├── config.js              .env loading and partner configuration
├── logger.js              Structured run logging
├── report-files.js        Download naming, validation and funnel handoff
└── run-report.js          Shared automation runner
```

## Adding a partner

Create `src/partners/<partner-id>.js` and export:

```js
module.exports = {
  id: "partner-id",
  displayName: "Partner Name",
  defaults: {
    startUrl: "https://example.com/login",
    downloadDir: "downloads/partner-id/raw",
    logPrefix: "partner-id-report",
    fallbackExtension: ".xlsx",
  },
  async run({ context, page, runtime, logger, runId, logDir }) {
    // Check authentication, sign in from .env when required,
    // perform the dashboard workflow, and return the download.
    return { page, download };
  },
};
```

Partner credentials use the uppercase partner ID as their prefix:

```dotenv
PARTNER_ID_USERNAME=
PARTNER_ID_PASSWORD=
```

New partners must use the shared ephemeral-authentication policy and must not
persist browser authentication state.

## Troubleshooting

### The browser closes at 2FA

Set `HEADLESS=false` and increase `DATAWRKZZ_AUTH_TIMEOUT_MS` if more time is
needed to enter the verification code.

### A dashboard control cannot be found

Run with `HEADLESS=false`, then inspect the latest screenshot, log, and trace in
`logs/`. Selectors should use accessible roles, labels, or visible text rather
than element positions.

### A report download times out

Increase `DOWNLOAD_TIMEOUT_MS` in `.env` and confirm that the dashboard actually
started generating the export.

## Security

- Never commit `.env`, downloaded reports, logs, traces, or browser profiles.
- Never hard-code credentials in partner modules.
- Do not log passwords, verification codes, cookies, or authorization headers.
- Treat screenshots and traces as sensitive because they may contain dashboard
  data.
