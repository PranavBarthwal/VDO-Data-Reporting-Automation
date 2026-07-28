# Modular Partner Report Automation

This Playwright project downloads and validates reports from partner
dashboards through independently extensible workflow modules.

## Supported partners

| Partner | Workflow | Output |
|---|---|---|
| `vdo` | Unified Reporting → Generate Report → Save & Export → Export as Excel | XLS/XLSX |
| `highr` | Login/SSO → Analytics Connect → Month To Date → Sites → Excel icon | CSV |

The shared runner provides:

- Headed or headless Chromium configuration
- A separate persistent browser profile for each partner
- Structured JSON-lines logs
- Dashboard readiness checks, zoom reset, dimensions, and screenshots
- Playwright tracing and failure screenshots
- Timestamped download filenames
- XLS, XLSX, CSV, and TSV validation
- Optional atomic reporting-funnel handoff

## Windows setup

### 1. Install dependencies

Install Node.js 20 or newer, then run:

```powershell
npm.cmd install
npx.cmd playwright install chromium
```

### 2. Create local configuration

Copy the example:

```powershell
Copy-Item .env.example .env
```

The `.env` file is ignored by Git. Keep all real credentials only in that
file.

### 3. Configure browser visibility

```text
HEADLESS=false
```

- `HEADLESS=false` opens a visible, maximized, manually resizable Chromium
  window using `--start-maximized` and `viewport: null`.
- `HEADLESS=true` runs invisibly with a fixed `1920×1080` viewport.

## VDO.AI

### One-time or renewed authentication

For automatic recovery when the saved VDO session expires, configure:

```text
VDO_USERNAME=your-vdo-username
VDO_PASSWORD=your-vdo-password
```

The VDO workflow first tries the saved profile. If it reaches the login page,
it uses these credentials and continues automatically. Credentials are never
written to logs.

If credentials are not configured, or VDO requests MFA/a one-time code, use
the manual setup:

```powershell
npm.cmd run setup-auth
```

Complete the login in the visible browser and press Enter in PowerShell after
the dashboard is loaded. The session is stored in:

```text
.auth\vdo-profile
```

Run VDO:

```powershell
npm.cmd run run:vdo
```

The validated workbook is saved under:

```text
downloads\raw
```

The VDO workflow assumes its report filters, dimensions, metrics, and duration
are already configured in Unified Reporting.

## Highr Analytics

Add credentials to `.env`:

```text
HIGHR_USERNAME=your-highr-username
HIGHR_PASSWORD=your-highr-password
```

Run Highr:

```powershell
npm.cmd run run:highr
```

The workflow:

1. Opens `https://analytics.highr.ai/login`.
2. Logs in through the Highr Products login when required.
3. Finds Analytics under Active Products and clicks **Connect**.
4. Opens `https://analytics.highr.ai/dashboard`.
5. Selects **Month To Date**.
6. Changes the table dimension from **Date** to **Sites**.
7. Clicks the Excel icon.
8. Saves and validates the downloaded CSV.

Highr uses its own saved browser profile:

```text
.auth\highr-profile
```

Validated Highr exports are saved under:

```text
downloads\highr\raw
```

Although the dashboard control is shown as Excel, Highr currently downloads
`My_Report.csv`.

## Generic partner commands

The default remains VDO for backward compatibility:

```powershell
npm.cmd run run
```

Run a partner through the generic CLI:

```powershell
npm.cmd run run -- --partner highr
```

List installed partner modules:

```powershell
npm.cmd run partners
```

## Adding another partner

Partner modules under `src/partners/` are auto-discovered. Adding a partner
does not require editing the shared runner or registry.

Create `src/partners/example.js`:

```javascript
"use strict";

module.exports = {
  id: "example",
  displayName: "Example Analytics",
  defaults: {
    startUrl: "https://example.com/login",
    profileDir: ".auth/example-profile",
    downloadDir: "downloads/example/raw",
    logPrefix: "example-report",
    fallbackExtension: ".xlsx",
  },

  async run({ page, context, runtime, logger, runId }) {
    // Partner-specific login, filtering, and export steps.
    // Use runtime.stepTimeoutMs and runtime.downloadTimeoutMs.

    const downloadPromise = page.waitForEvent("download", {
      timeout: runtime.downloadTimeoutMs,
    });

    // Click the partner's export control here.

    return {
      page,
      download: await downloadPromise,
    };
  },
};
```

The shared runner automatically supplies the browser context, page, runtime
configuration, logger, run ID, download saving, validation, funnel handoff,
tracing, screenshots, and cleanup.

The new partner can then run immediately:

```powershell
npm.cmd run run -- --partner example
```

Partner environment variables use the uppercase partner ID:

```text
EXAMPLE_START_URL=https://example.com/login
EXAMPLE_PROFILE_DIR=.auth/example-profile
EXAMPLE_DOWNLOAD_DIR=downloads/example/raw
EXAMPLE_USERNAME=...
EXAMPLE_PASSWORD=...
EXAMPLE_FUNNEL_INBOX_DIR=C:\reporting-funnel\example-inbox
```

## Configuration

| Setting | Default | Purpose |
|---|---:|---|
| `PARTNER` | `vdo` | Default partner used by `npm.cmd run run` |
| `HEADLESS` | `true` | Browser visibility and viewport policy |
| `STEP_TIMEOUT_MS` | `30000` | Ordinary navigation and interaction timeout |
| `REPORT_TIMEOUT_MS` | `600000` | Long report-generation timeout |
| `DOWNLOAD_TIMEOUT_MS` | `600000` | Browser download timeout |
| `LOG_DIR` | `logs` | Logs, screenshots, and traces |
| `FUNNEL_INBOX_DIR` | Empty | Shared fallback reporting-funnel inbox |
| `PROFILE_DIR` | `.auth/vdo-profile` | Legacy VDO profile override |
| `DOWNLOAD_DIR` | `downloads/raw` | Legacy VDO download override |
| `DASHBOARD_URL` | `https://dash.vdo.ai/` | Legacy VDO URL override |
| `VDO_USERNAME` | Empty | VDO automatic-login username |
| `VDO_PASSWORD` | Empty | VDO automatic-login password |
| `HIGHR_USERNAME` | Empty | Highr automatic-login username |
| `HIGHR_PASSWORD` | Empty | Highr automatic-login password |
| `HIGHR_PROFILE_DIR` | `.auth/highr-profile` | Highr browser profile |
| `HIGHR_DOWNLOAD_DIR` | `downloads/highr/raw` | Highr validated downloads |
| `HIGHR_FUNNEL_INBOX_DIR` | Empty | Highr-specific funnel inbox |

A partner-specific funnel setting takes precedence over the shared
`FUNNEL_INBOX_DIR`.

## Scheduling

Windows wrappers:

```text
run-daily.bat
run-highr-daily.bat
```

Linux wrappers:

```text
run-daily.sh
run-highr-daily.sh
```

Configure Windows Task Scheduler to run the appropriate `.bat` file under the
same Windows account that owns the saved browser profiles. Prevent overlapping
runs and enable retry after failure.

## Logs and diagnostics

Normal logs:

```text
logs\vdo-report-<run-id>.log
logs\highr-report-<run-id>.log
```

Dashboard screenshots:

```text
logs\dashboard-loaded-<run-id>.png
logs\dashboard-loaded-highr-<run-id>.png
```

Failure evidence:

```text
logs\failure-<run-id>.png
logs\failure-<run-id>.zip
logs\failure-<partner>-<run-id>.png
logs\failure-<partner>-<run-id>.zip
```

The original VDO naming is preserved; other partners include their ID. Open a
trace with:

```powershell
npx.cmd playwright show-trace logs\failure-<run-id>.zip
```

Logs record the partner, headless mode, launch configuration, URL, title,
window dimensions, selector matches, scrolling, enabled state, click attempts,
downloads, validation, and funnel handoff.

## Validation

- XLSX files must have a ZIP-based workbook signature.
- Legacy XLS files must have the expected compound-document signature.
- CSV and TSV files must be nonempty, must not be HTML error/login pages, and
  must contain a valid multi-column header.

This prevents login pages and HTML errors from entering the reporting funnel.

## Common failures

### VDO authentication expired

Configure `VDO_USERNAME` and `VDO_PASSWORD` in `.env` for automatic recovery.
If VDO requires MFA, run `npm.cmd run setup-auth`.

Then rerun `npm.cmd run run:vdo`.

### Highr authentication failed

Verify `HIGHR_USERNAME` and `HIGHR_PASSWORD` in `.env`. Credentials are not
written to logs.

### A control changed

Run with `HEADLESS=false`, inspect the partner-tagged failure screenshot and
trace, and update only that partner module. Shared download and validation code
should not need to change.

### A report needs more time

Increase the appropriate timeout in `.env`:

```text
REPORT_TIMEOUT_MS=1200000
DOWNLOAD_TIMEOUT_MS=1200000
```
