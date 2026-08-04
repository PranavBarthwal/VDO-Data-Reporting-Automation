"use strict";

const path = require("node:path");
const { prepareDashboardPage } = require("../browser-session");
const {
  clickMatchedLocator,
  findVisibleLocator,
} = require("../browser-helpers");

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
    const count = Math.min(await matches.count().catch(() => 0), 30);
    for (let index = 0; index < count; index += 1) {
      if (await matches.nth(index).isVisible().catch(() => false)) return true;
    }
  }
  return false;
}

async function dashboardMarkerVisible(page) {
  for (const { scope } of scopes(page)) {
    const filters = scope.getByText(/^\s*Filters\s*$/i);
    const run = scope.getByRole("button", { name: /^\s*Run\s*$/i });
    if (
      (await filters.first().isVisible().catch(() => false)) ||
      (await run.first().isVisible().catch(() => false))
    ) {
      return true;
    }
  }
  return false;
}

async function waitForLoginOrDashboard(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const passwordVisible = await anyVisibleInFrames(
      page,
      'input[type="password"]',
    );
    const dashboardVisible = await dashboardMarkerVisible(page);
    if (passwordVisible || dashboardVisible) {
      return { passwordVisible, dashboardVisible };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { passwordVisible: false, dashboardVisible: false };
}

async function ensureAuthenticated(page, runtime, logger) {
  let state = await waitForLoginOrDashboard(page, runtime.stepTimeoutMs);
  if (state.dashboardVisible && !state.passwordVisible) {
    logger.info("AUTH-01", "Eskimi is already authenticated for this browser run.", {
      currentUrl: page.url(),
    });
    return page;
  }
  if (!state.passwordVisible) {
    throw new Error(`Eskimi login or reporting UI did not become ready at ${page.url()}.`);
  }
  if (!runtime.credentials.username || !runtime.credentials.password) {
    throw new Error(
      "Eskimi is logged out. Set ESKIMI_USERNAME and ESKIMI_PASSWORD in .env.",
    );
  }

  logger.info("AUTH-01", "Eskimi is logged out; signing in with .env credentials.", {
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
    "Eskimi username field",
    logger,
    "AUTH-02",
  );
  const password = await findVisibleLocator(
    inAllFrames(page, (scope) => [
      { label: "password input", locator: scope.locator('input[type="password"]') },
    ]),
    runtime.stepTimeoutMs,
    "Eskimi password field",
    logger,
    "AUTH-02",
  );
  await username.locator.fill(runtime.credentials.username);
  await password.locator.fill(runtime.credentials.password);

  const login = await findVisibleLocator(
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
    "Eskimi login button",
    logger,
    "AUTH-03",
  );
  await clickMatchedLocator({
    match: login,
    timeoutMs: runtime.stepTimeoutMs,
    description: "Eskimi login button",
    logger,
    step: "AUTH-03",
  });

  const deadline = Date.now() + runtime.authTimeoutMs;
  while (Date.now() < deadline) {
    if (await dashboardMarkerVisible(page)) {
      logger.info("AUTH-04", "Eskimi credential login completed.", {
        currentUrl: page.url(),
      });
      return page;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `Eskimi authentication did not complete within ${runtime.authTimeoutMs} ms.`,
  );
}

function fieldCandidates(page, label) {
  const exact = new RegExp(`^\\s*${label}\\s*$`, "i");
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return inAllFrames(page, (scope) => {
    const labelText = scope.getByText(exact);
    return [
      {
        label: `${label} combobox by accessible name`,
        locator: scope.getByRole("combobox", { name: exact }),
      },
      {
        label: `${label} control by label`,
        locator: scope.getByLabel(exact),
      },
      {
        label: `${label} button by accessible name`,
        locator: scope.getByRole("button", { name: exact }),
      },
      {
        label: `${label} accessible attribute`,
        locator: scope.locator(
          `[aria-label*="${escaped}" i], [title*="${escaped}" i], [name*="${escaped}" i], [placeholder*="${escaped}" i]`,
        ),
      },
      {
        label: `${label} control within labelled field`,
        locator: labelText
          .locator(
            "xpath=ancestor::*[self::div or self::section or self::fieldset][.//select or .//button or .//*[@role='combobox']][1]",
          )
          .locator("select, [role='combobox'], button, input")
          .first(),
      },
      {
        label: `${label} control following label text`,
        locator: labelText.locator(
          "xpath=following::*[self::select or self::button or @role='combobox'][1]",
        ),
      },
    ];
  });
}

async function findField(page, label, runtime, logger, step) {
  return findVisibleLocator(
    fieldCandidates(page, label),
    runtime.stepTimeoutMs,
    `${label} filter`,
    logger,
    step,
  );
}

async function selectNativeOption(locator, optionPattern) {
  const isSelect = await locator
    .evaluate((element) => element.tagName.toLowerCase() === "select")
    .catch(() => false);
  if (!isSelect) return false;
  const options = await locator.locator("option").allTextContents();
  const option = options.find((text) => optionPattern.test(text.trim()));
  if (!option) return false;
  await locator.selectOption({ label: option });
  return true;
}

async function findOptionWithScrolling({
  page,
  field,
  optionPattern,
  optionDescription,
  runtime,
  logger,
  step,
}) {
  const deadline = Date.now() + runtime.stepTimeoutMs;
  let lastProgressLog = 0;

  while (Date.now() < deadline) {
    const candidates = inAllFrames(page, (scope) => [
      {
        label: `${optionDescription} role=option`,
        locator: scope.getByRole("option", { name: optionPattern }),
      },
      {
        label: `${optionDescription} role=menuitem`,
        locator: scope.getByRole("menuitem", { name: optionPattern }),
      },
      {
        label: `${optionDescription} checkbox`,
        locator: scope.getByRole("checkbox", { name: optionPattern }),
      },
      {
        label: `${optionDescription} visible text`,
        locator: scope.getByText(optionPattern),
      },
    ]);

    for (const candidate of candidates) {
      const count = Math.min(await candidate.locator.count().catch(() => 0), 20);
      for (let index = 0; index < count; index += 1) {
        const locator = candidate.locator.nth(index);
        await locator.scrollIntoViewIfNeeded({ timeout: 2_000 }).catch(() => null);
        const [visible, enabled] = await Promise.all([
          locator.isVisible().catch(() => false),
          locator.isEnabled().catch(() => false),
        ]);
        if (visible && enabled) {
          const match = {
            locator,
            label: `${candidate.label} (match ${index + 1}/${count})`,
          };
          logger.info(step, `Found visible and enabled ${optionDescription}.`, {
            selector: match.label,
          });
          return match;
        }
      }
    }

    let scrolledContainer = false;
    for (const { scope } of scopes(page)) {
      const containers = scope.locator(
        '[role="listbox"]:visible, .ng-dropdown-panel-items:visible, .select2-results__options:visible, .dropdown-menu:visible, .choices__list--dropdown:visible, .cdk-virtual-scroll-viewport:visible, .rc-virtual-list-holder:visible, [class*="virtual-list" i]:visible, [class*="menu-list" i]:visible, [class*="menulist" i]:visible, [class*="option-list" i]:visible',
      );
      const count = Math.min(await containers.count().catch(() => 0), 10);
      for (let index = 0; index < count; index += 1) {
        const moved = await containers
          .nth(index)
          .evaluate((element) => {
            const before = element.scrollTop;
            const distance = Math.max(element.clientHeight * 0.8, 200);
            element.scrollTop = Math.min(
              element.scrollTop + distance,
              element.scrollHeight,
            );
            element.dispatchEvent(new Event("scroll", { bubbles: true }));
            return element.scrollTop > before;
          })
          .catch(() => false);
        scrolledContainer = scrolledContainer || moved;
      }
    }

    if (!scrolledContainer) {
      await field.locator.press("End").catch(() => null);
      await page.keyboard.press("PageDown").catch(() => null);
    }
    if (Date.now() - lastProgressLog >= 5_000) {
      logger.info(step, `Scrolling the open dropdown to find ${optionDescription}.`, {
        scrolledContainer,
      });
      lastProgressLog = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error(
    `Could not find ${optionDescription} after scrolling the dropdown for ${runtime.stepTimeoutMs} ms.`,
  );
}

async function chooseFilterValue({
  page,
  label,
  optionPattern,
  optionDescription,
  runtime,
  logger,
  step,
}) {
  const field = await findField(page, label, runtime, logger, step);
  if (await selectNativeOption(field.locator, optionPattern)) {
    logger.info(step, `Selected ${optionDescription} from ${label}.`, {
      selector: field.label,
      controlType: "native select",
    });
    return;
  }

  await clickMatchedLocator({
    match: field,
    timeoutMs: runtime.stepTimeoutMs,
    description: `${label} filter`,
    logger,
    step,
  });
  const option = await findOptionWithScrolling({
    page,
    field,
    optionPattern,
    optionDescription,
    runtime,
    logger,
    step,
  });
  const checked = await option.locator.isChecked().catch(() => false);
  if (!checked) {
    await clickMatchedLocator({
      match: option,
      timeoutMs: runtime.stepTimeoutMs,
      description: `${optionDescription} option`,
      logger,
      step,
    });
  } else {
    logger.info(step, `${optionDescription} was already selected.`, {
      selector: option.label,
    });
  }
  await page.keyboard.press("Escape").catch(() => null);
}

async function clickAction(page, name, runtime, logger, step) {
  const exact = new RegExp(`^\\s*${name}\\s*$`, "i");
  const match = await findVisibleLocator(
    inAllFrames(page, (scope) => [
      { label: `${name} button`, locator: scope.getByRole("button", { name: exact }) },
      { label: `${name} link`, locator: scope.getByRole("link", { name: exact }) },
      {
        label: `${name} accessible attribute`,
        locator: scope.locator(`[aria-label="${name}" i], [title="${name}" i]`),
      },
      { label: `${name} visible text`, locator: scope.getByText(exact) },
    ]),
    runtime.stepTimeoutMs,
    `${name} control`,
    logger,
    step,
  );
  await clickMatchedLocator({
    match,
    timeoutMs: runtime.stepTimeoutMs,
    description: `${name} control`,
    logger,
    step,
  });
}

module.exports = {
  id: "eskimi",
  displayName: "Eskimi",
  defaults: {
    startUrl: "https://etr.eskimi.com/",
    downloadDir: "downloads/eskimi/raw",
    logPrefix: "eskimi-report",
    fallbackExtension: ".csv",
    stepTimeoutMs: 120_000,
    authTimeoutMs: 120_000,
    reportTimeoutMs: 300_000,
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
      screenshotPath: path.join(logDir, `eskimi-dashboard-loaded-${runId}.png`),
    });

    await chooseFilterValue({
      page,
      label: "Date",
      optionPattern: /^\s*This month\s*$/i,
      optionDescription: "This month",
      runtime,
      logger,
      step: "FLOW-02",
    });
    await chooseFilterValue({
      page,
      label: "Timezone",
      optionPattern:
        /(?:Australia\s*\/\s*Perth.*UTC\s*\+?08:00|UTC\s*\+?08:00.*Australia\s*\/\s*Perth)/i,
      optionDescription: "Australia/Perth (UTC+08:00)",
      runtime,
      logger,
      step: "FLOW-03",
    });
    await chooseFilterValue({
      page,
      label: "Countries",
      optionPattern: /^\s*Select all\s*$/i,
      optionDescription: "Select all countries",
      runtime,
      logger,
      step: "FLOW-04",
    });
    await chooseFilterValue({
      page,
      label: "Device Types",
      optionPattern: /^\s*Select all\s*$/i,
      optionDescription: "Select all devices",
      runtime,
      logger,
      step: "FLOW-05",
    });

    await clickAction(page, "Run", runtime, logger, "FLOW-06");
    logger.info("FLOW-06", "Eskimi report run requested; waiting for Export.", {
      timeoutMs: runtime.reportTimeoutMs,
    });
    const exportMatch = await findVisibleLocator(
      inAllFrames(page, (scope) => [
        { label: "Export button", locator: scope.getByRole("button", { name: /^\s*Export\s*$/i }) },
        { label: "Export link", locator: scope.getByRole("link", { name: /^\s*Export\s*$/i }) },
        { label: "Export visible text", locator: scope.getByText(/^\s*Export\s*$/i) },
      ]),
      runtime.reportTimeoutMs,
      "Export control",
      logger,
      "FLOW-07",
    );
    await clickMatchedLocator({
      match: exportMatch,
      timeoutMs: runtime.stepTimeoutMs,
      description: "page Export control",
      logger,
      step: "FLOW-07",
    });

    logger.info("FLOW-08", "Page Export clicked; waiting for the Reporting Export modal.");
    const modalExport = await findVisibleLocator(
      inAllFrames(page, (scope) => {
        const modalTitle = scope.getByText(/^\s*Reporting Export\s*$/i);
        return [
          {
            label: "Export button in Reporting Export dialog",
            locator: scope
              .getByRole("dialog")
              .filter({ hasText: /Reporting Export/i })
              .getByRole("button", { name: /^\s*Export\s*$/i }),
          },
          {
            label: "Export button in Reporting Export modal",
            locator: scope
              .locator('.modal:visible, [class*="modal" i]:visible')
              .filter({ hasText: /Reporting Export/i })
              .getByRole("button", { name: /^\s*Export\s*$/i }),
          },
          {
            label: "Export button in modal ancestor of Reporting Export title",
            locator: modalTitle
              .locator(
                "xpath=ancestor::*[@role='dialog' or contains(@class, 'modal')][1]",
              )
              .getByRole("button", { name: /^\s*Export\s*$/i }),
          },
        ];
      }),
      runtime.stepTimeoutMs,
      "Export button in Reporting Export modal",
      logger,
      "FLOW-08",
    );
    const downloadPromise = page.waitForEvent("download", {
      timeout: runtime.downloadTimeoutMs,
    });
    await clickMatchedLocator({
      match: modalExport,
      timeoutMs: runtime.stepTimeoutMs,
      description: "Export button in Reporting Export modal",
      logger,
      step: "FLOW-08",
    });
    logger.info("FLOW-08", "Modal Export clicked; waiting for the report download.", {
      timeoutMs: runtime.downloadTimeoutMs,
    });
    return { page, download: await downloadPromise };
  },
};
