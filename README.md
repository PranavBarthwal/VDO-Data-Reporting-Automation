# VDO.AI Unified Reporting Automation

This Playwright automation performs the following sequence:

1. Opens `https://dash.vdo.ai/`.
2. Opens **Stats → Unified Reporting**.
3. Clicks **Generate Report**.
4. Waits for the report and clicks **Save & Export**.
5. Clicks **Export as Excel**.
6. Saves and validates the Excel file locally.
7. Optionally copies it atomically to a reporting-funnel inbox.

Every step is written to the terminal and to a JSON-lines log file under
`logs/`. If a run fails, the project also saves a full-page screenshot and a
Playwright trace under `logs/`.

## Important assumptions

- The report filters, dimensions, metrics and duration are already configured
  in Unified Reporting before **Generate Report** is clicked.
- The project does not store a username or password. It uses a dedicated,
  persistent Chromium profile created during the one-time login setup.
- If VDO.AI expires the session or requests MFA again, rerun
  `npm.cmd run setup-auth` on Windows.
- The local computer must be powered on and awake when the scheduled task runs.

## Windows setup

### 1. Install Node.js

Install Node.js 20 LTS or newer from:

https://nodejs.org/

Open PowerShell and verify:

```powershell
node --version
npm --version
```

### 2. Open this project

Extract the project ZIP, then open PowerShell inside the extracted
`vdo-unified-report-automation` folder.

### 3. Install the project

```powershell
npm install
npx playwright install chromium
```

### 4. Complete the one-time login

```powershell
npm.cmd run setup-auth
```

A visible, maximized Chromium window will open. It uses the actual browser
window size (`viewport: null`), and you can resize or maximize it manually:

1. Complete the VDO.AI login manually.
2. Wait until the dashboard is fully visible.
3. Return to PowerShell.
4. Press Enter.

The session is stored only in `.auth/vdo-profile` on this machine. Never share
that folder or commit it to Git.

### 5. Test the automation

```powershell
npm.cmd run run
```

The Excel report should appear in:

```text
downloads\raw\
```

Logs should appear in:

```text
logs\
```

### 6. Troubleshoot with a visible browser

Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

Change:

```text
HEADLESS=false
```

Run again:

```powershell
npm.cmd run run
```

You will be able to watch each dashboard action in a visible, maximized
Chromium window. The browser remains manually resizable.

With `HEADLESS=true`, Chromium runs invisibly with a fixed Playwright viewport
of `1920×1080`.

### 7. Connect the reporting funnel

In `.env`, configure the folder watched by your reporting funnel:

```text
FUNNEL_INBOX_DIR=C:\reporting-funnel\inbox
```

After the Excel file passes validation, the automation copies it to that
directory using a `.partial` temporary file and then renames it atomically.
This prevents the funnel from reading an incomplete file.

### 8. Schedule it daily on Windows

First run `run-daily.bat` manually and verify that it succeeds.

Open **Task Scheduler**:

1. Select **Create Task**.
2. Name it `VDO Unified Report Download`.
3. Under **Triggers**, add a daily time after the report data is available.
4. Under **Actions**, choose **Start a program**.
5. Set **Program/script** to the full path of `run-daily.bat`.
6. Set **Start in** to the full project-folder path.
7. Under **Conditions**, disable the option that prevents execution on battery
   power if appropriate for this machine.
8. Under **Settings**, enable retry after failure and prevent overlapping runs.

Use the same Windows account that completed `npm.cmd run setup-auth`, because
that account owns the saved browser profile.

## Linux setup

Install:

```bash
npm install
npx playwright install --with-deps chromium
chmod +x run-daily.sh
```

Complete login on a machine with a visible browser:

```bash
npm run setup-auth
```

Test:

```bash
npm run run
```

Example cron entry for 08:00 every day:

```cron
0 8 * * * /absolute/path/vdo-unified-report-automation/run-daily.sh
```

## Configuration

Copy `.env.example` to `.env` and override only what is required.

| Setting | Default | Purpose |
|---|---:|---|
| `DASHBOARD_URL` | `https://dash.vdo.ai/` | Initial dashboard URL |
| `HEADLESS` | `true` | Runs Chromium in the background |
| `STEP_TIMEOUT_MS` | `30000` | Ordinary navigation/click timeout |
| `REPORT_TIMEOUT_MS` | `600000` | Wait for report generation |
| `DOWNLOAD_TIMEOUT_MS` | `600000` | Wait for Excel download |
| `PROFILE_DIR` | `.auth/vdo-profile` | Dedicated saved login profile |
| `DOWNLOAD_DIR` | `downloads/raw` | Local validated download directory |
| `LOG_DIR` | `logs` | Logs, screenshots and traces |
| `FUNNEL_INBOX_DIR` | Empty | Optional reporting-funnel inbox |

Browser sizing is selected automatically:

- `HEADLESS=false`: visible maximized Chromium, `--start-maximized`, and
  `viewport: null`.
- `HEADLESS=true`: invisible Chromium with a fixed `1920×1080` viewport and no
  maximize argument.

## Logs and failure evidence

Normal log:

```text
logs\vdo-report-<run-id>.log
```

Dashboard verification screenshot:

```text
logs\dashboard-loaded-<run-id>.png
```

Failure files:

```text
logs\failure-<run-id>.png
logs\failure-<run-id>.zip
```

Open a failure trace with:

```powershell
npx playwright show-trace logs\failure-<run-id>.zip
```

The logs contain:

- Browser startup
- Dashboard navigation
- Authentication check
- Stats and Unified Reporting navigation
- Generate Report click
- Report-ready detection
- Save & Export click
- Export as Excel click
- Download path
- Excel signature and file-size validation
- Funnel handoff
- Complete errors and diagnostic artifact paths

## Common failures

### Authentication required

Run:

```powershell
npm.cmd run setup-auth
```

Then rerun the automation.

### Button not found

Set `HEADLESS=false` and rerun. The dashboard wording or HTML may have changed.
Review the failure screenshot and trace. Selectors are centralized in
`src/browser-helpers.js`.

### Report takes longer than ten minutes

Increase these values in `.env`:

```text
REPORT_TIMEOUT_MS=1200000
DOWNLOAD_TIMEOUT_MS=1200000
```

### The file fails validation

The script validates the XLS/XLSX file signature so that an HTML error page
cannot enter the reporting funnel. Check the failure screenshot and login
status.
