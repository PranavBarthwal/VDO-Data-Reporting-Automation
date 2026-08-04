"use strict";

const path = require("node:path");
const { prepareDashboardPage } = require("../browser-session");
const {
  clickMatchedLocator,
  findVisibleLocator,
} = require("../browser-helpers");

const REPORT_URL = /\/vprism\/monetisation\/reports/i;
const LOGIN_URL = /login|sign-?in|auth/i;

function scopes(page) {
  return page.frames().map((frame, index) => ({
    scope: frame,
    name: index === 0 ? "main frame" : `child frame ${index}`,
  }));
}

function inAllFrames(page, factories) {
  return scopes(page).flatMap(({ scope, name }) =>
    factories(scope).map((candidate) => ({
      label: `${candidate.label} in ${name}`,
      locator: candidate.locator,
    })),
  );
}

async function anyVisibleInFrames(page, selector) {
  for (const { scope } of scopes(page)) {
    const matches = scope.locator(selector);
    const count = Math.min(await matches.count().catch(() => 0), 20);
    for (let index = 0; index < count; index += 1) {
      if (await matches.nth(index).isVisible().catch(() => false)) return true;
    }
  }
  return false;
}

async function waitForLoginOrReport(page, timeoutMs, logger) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const passwordVisible = await anyVisibleInFrames(
      page,
      'input[type="password"]',
    );
    const reportVisible = await scopes(page).reduce(async (result, { scope }) =>
      (await result) ||
      (await scope.locator('table, [role="table"], [role="grid"]').first().isVisible().catch(() => false)),
    Promise.resolve(false));
    const navigationVisible = await scopes(page).reduce(
      async (result, { scope }) =>
        (await result) ||
        (await scope
          .getByRole("button", { name: /^\s*2\s*$/i })
          .first()
          .isVisible()
          .catch(() => false)) ||
        (await scope
          .getByRole("link", { name: /^\s*2\s*$/i })
          .first()
          .isVisible()
          .catch(() => false)),
      Promise.resolve(false),
    );
    if (passwordVisible || reportVisible || navigationVisible) {
      return { passwordVisible, reportVisible, navigationVisible };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  logger.warn("AUTH-01", "Neither the login form nor report UI appeared before timeout.", {
    timeoutMs,
    currentUrl: page.url(),
  });
  return {
    passwordVisible: false,
    reportVisible: false,
    navigationVisible: false,
  };
}

async function ensureAuthenticated(page, runtime, logger) {
  let state = await waitForLoginOrReport(page, runtime.stepTimeoutMs, logger);
  if (
    !state.passwordVisible &&
    (state.reportVisible || state.navigationVisible) &&
    !LOGIN_URL.test(page.url())
  ) {
    logger.info("AUTH-01", "Silverpush is already authenticated for this browser run.", {
      currentUrl: page.url(),
    });
    return page;
  }

  if (!state.passwordVisible) {
    throw new Error(
      `Silverpush login or report UI did not become ready at ${page.url()}.`,
    );
  }

  if (!runtime.credentials.username || !runtime.credentials.password) {
    throw new Error(
      "Silverpush is logged out. Set SILVERPUSH_USERNAME and SILVERPUSH_PASSWORD in .env.",
    );
  }

  logger.info("AUTH-01", "Silverpush is logged out; signing in with .env credentials.", {
    currentUrl: page.url(),
  });
  const username = await findVisibleLocator(
    inAllFrames(page, (scope) => [
      {
        label: "username field by accessible name",
        locator: scope.getByRole("textbox", { name: /email|user(?:name)?/i }),
      },
      {
        label: "email or username input",
        locator: scope.locator(
          'input[type="email"], input[name*="email" i], input[name*="user" i], input[autocomplete="username"]',
        ),
      },
    ]),
    runtime.stepTimeoutMs,
    "Silverpush username field",
    logger,
    "AUTH-02",
  );
  const password = await findVisibleLocator(
    inAllFrames(page, (scope) => [
      {
        label: "password input",
        locator: scope.locator('input[type="password"]'),
      },
    ]),
    runtime.stepTimeoutMs,
    "Silverpush password field",
    logger,
    "AUTH-02",
  );
  await username.locator.fill(runtime.credentials.username);
  await password.locator.fill(runtime.credentials.password);

  const submit = await findVisibleLocator(
    inAllFrames(page, (scope) => [
      {
        label: "login button by accessible name",
        locator: scope.getByRole("button", { name: /log ?in|sign ?in/i }),
      },
      {
        label: "login submit control",
        locator: scope.locator('button[type="submit"], input[type="submit"]'),
      },
    ]),
    runtime.stepTimeoutMs,
    "Silverpush login button",
    logger,
    "AUTH-03",
  );
  await clickMatchedLocator({
    match: submit,
    timeoutMs: runtime.stepTimeoutMs,
    description: "Silverpush login button",
    logger,
    step: "AUTH-03",
  });

  const deadline = Date.now() + runtime.authTimeoutMs;
  while (Date.now() < deadline) {
    const passwordStillVisible = await anyVisibleInFrames(
      page,
      'input[type="password"]',
    );
    if (!passwordStillVisible && !LOGIN_URL.test(page.url())) {
      logger.info("AUTH-04", "Silverpush credential login completed.", {
        currentUrl: page.url(),
      });
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (await anyVisibleInFrames(page, 'input[type="password"]')) {
    throw new Error(
      "Silverpush login did not complete before the authentication timeout. Check the credentials in .env.",
    );
  }

  if (!REPORT_URL.test(page.url())) {
    await page.goto(runtime.startUrl, {
      waitUntil: "domcontentloaded",
      timeout: runtime.stepTimeoutMs,
    });
  }
  return page;
}

async function clickNamedControl(page, runtime, logger, step, name, description) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exactName = new RegExp(
    `^\\s*${escapedName}\\s*(?:\\.\\.\\.|\\u2026)?\\s*$`,
    "i",
  );
  const match = await findVisibleLocator(
    inAllFrames(page, (scope) => [
      { label: `role=button name="${name}"`, locator: scope.getByRole("button", { name: exactName }) },
      { label: `role=menuitem name="${name}"`, locator: scope.getByRole("menuitem", { name: exactName }) },
      { label: `role=link name="${name}"`, locator: scope.getByRole("link", { name: exactName }) },
      {
        label: `clickable menu-item ancestor of text="${name}"`,
        locator: scope
          .getByText(exactName)
          .locator(
            "xpath=ancestor::*[@role='menuitem' or self::button or self::a][1]",
          ),
      },
      { label: `visible text="${name}"`, locator: scope.getByText(exactName) },
      {
        label: `aria-label/title="${name}"`,
        locator: scope.locator(`[aria-label="${name}" i], [title="${name}" i]`),
      },
    ]),
    runtime.stepTimeoutMs,
    description,
    logger,
    step,
  );
  await clickMatchedLocator({
    match,
    timeoutMs: runtime.stepTimeoutMs,
    description,
    logger,
    step,
  });
  return match;
}

async function openColumnMenu(page, runtime, logger) {
  const deadline = Date.now() + runtime.stepTimeoutMs;
  while (Date.now() < deadline) {
    for (const { scope, name } of scopes(page)) {
      const headers = scope.locator(
        '.simple-table .headerCell, .table .headerCell, .headerRow .headerCell, [role="columnheader"], thead th, [class*="column-header" i], [class*="table-header" i]',
      );
      const count = Math.min(await headers.count().catch(() => 0), 30);
      for (let index = 0; index < count; index += 1) {
        const header = headers.nth(index);
        if (!(await header.isVisible().catch(() => false))) continue;
        logger.info("FLOW-02", "Hovering a visible table column header to reveal its menu.", {
          frame: name,
          columnIndex: index,
          columnName: (await header.innerText().catch(() => "")).trim() || null,
        });
        await header.hover({ timeout: runtime.stepTimeoutMs }).catch(() => null);
        const menuCandidates = [
          scope.locator(
            'button.ng2-chart-menu-button, .ng2-chart-menu-button, button[class*="chart-menu-button" i], .mat-mdc-menu-trigger.menu-trigger',
          ),
          header.getByRole("button", { name: /more|options|menu/i }),
          header.locator('[aria-label*="more" i], [title*="more" i], [aria-label*="menu" i], [title*="menu" i]'),
          scope.getByRole("button", { name: /more|column options|column menu/i }),
          scope.locator('[aria-label*="more" i]:visible, [title*="more" i]:visible'),
        ];
        for (const candidate of menuCandidates) {
          const button = candidate.first();
          if (await button.isVisible().catch(() => false)) {
            const match = { locator: button, label: `column More control in ${name}` };
            await clickMatchedLocator({
              match,
              timeoutMs: runtime.stepTimeoutMs,
              description: "column More menu",
              logger,
              step: "FLOW-02",
            });
            return;
          }
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `Could not reveal a column More menu within ${runtime.stepTimeoutMs} ms.`,
  );
}

async function selectCsvExcel(page, runtime, logger) {
  const match = await findVisibleLocator(
    inAllFrames(page, (scope) => [
      {
        label: 'radio named "csv(Excel)"',
        locator: scope.getByRole("radio", { name: /csv\s*\(?\s*excel\s*\)?/i }),
      },
      {
        label: 'label text "csv(Excel)"',
        locator: scope.getByLabel(/csv\s*\(?\s*excel\s*\)?/i),
      },
      {
        label: 'visible text "csv(Excel)"',
        locator: scope.getByText(/^\s*csv\s*\(?\s*excel\s*\)?\s*$/i),
      },
    ]),
    runtime.stepTimeoutMs,
    "csv(Excel) export format",
    logger,
    "FLOW-05",
  );
  await clickMatchedLocator({
    match,
    timeoutMs: runtime.stepTimeoutMs,
    description: "csv(Excel) export format",
    logger,
    step: "FLOW-05",
  });
}

module.exports = {
  id: "silverpush",
  displayName: "Silverpush",
  defaults: {
    startUrl: "https://console.vprismtv.vidgyor.com/vprism/monetisation/reports",
    downloadDir: "downloads/silverpush/raw",
    logPrefix: "silverpush-report",
    fallbackExtension: ".csv",
    stepTimeoutMs: 120_000,
    authTimeoutMs: 120_000,
    downloadTimeoutMs: 600_000,
  },

  async run({ page, runtime, logger, runId, logDir }) {
    page = await ensureAuthenticated(page, runtime, logger);
    page.setDefaultTimeout(runtime.stepTimeoutMs);
    await prepareDashboardPage({
      page,
      logger,
      step: "FLOW-01",
      timeoutMs: runtime.stepTimeoutMs,
      screenshotPath: path.join(logDir, `silverpush-dashboard-loaded-${runId}.png`),
    });

    await clickNamedControl(page, runtime, logger, "FLOW-01", "2", 'left navigation button "2"');
    await findVisibleLocator(
      inAllFrames(page, (scope) => [
        {
          label: "Looker Studio simple table",
          locator: scope.locator(".lego-component.simple-table, .simple-table"),
        },
        {
          label: "Looker Studio table header row",
          locator: scope.locator(".headerRow:has(.headerCell)"),
        },
        { label: "table element", locator: scope.locator("table") },
        { label: "role=table", locator: scope.getByRole("table") },
        { label: "role=grid", locator: scope.getByRole("grid") },
      ]),
      runtime.stepTimeoutMs,
      "Silverpush report table",
      logger,
      "FLOW-02",
    );

    await openColumnMenu(page, runtime, logger);
    await clickNamedControl(page, runtime, logger, "FLOW-03", "Export Chart", "Export Chart menu item");
    await clickNamedControl(page, runtime, logger, "FLOW-04", "Export Data", "Export Data control");
    await selectCsvExcel(page, runtime, logger);

    const downloadPromise = page.waitForEvent("download", {
      timeout: runtime.downloadTimeoutMs,
    });
    await clickNamedControl(page, runtime, logger, "FLOW-06", "Export", "final Export button");
    logger.info("FLOW-06", "Export requested; waiting for the CSV download.", {
      timeoutMs: runtime.downloadTimeoutMs,
    });
    return { page, download: await downloadPromise };
  },
};
