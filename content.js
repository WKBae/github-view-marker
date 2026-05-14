(function () {
  const ROOT_ID = "github-view-marker-root";
  const STORAGE_PREFIX = "github-view-marker:v1:";
  const SETTINGS_PREFIX = "github-view-marker:settings:v1:";
  const OBSERVER_DEBOUNCE_MS = 250;
  const AUTO_MARK_DEBOUNCE_MS = 500;

  let observer = null;
  let renderTimer = null;
  let autoMarkTimer = null;

  function getPullRequestContext() {
    const match = location.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/(files|changes))?/);
    if (!match) return null;

    return {
      owner: match[1],
      repo: match[2],
      pull: match[3],
      repoKey: `${match[1]}/${match[2]}`,
      fileReviewPath: `/${match[1]}/${match[2]}/pull/${match[3]}/file_review`,
    };
  }

  function storageKey(repoKey) {
    return `${STORAGE_PREFIX}${repoKey}`;
  }

  function settingsKey(repoKey) {
    return `${SETTINGS_PREFIX}${repoKey}`;
  }

  function loadSettings(repoKey) {
    try {
      return {
        autoMark: JSON.parse(localStorage.getItem(settingsKey(repoKey)) || "{}").autoMark === true,
      };
    } catch {
      return { autoMark: false };
    }
  }

  function saveSettings(repoKey, settings) {
    localStorage.setItem(settingsKey(repoKey), JSON.stringify(settings));
  }

  function loadRules(repoKey) {
    try {
      const raw = localStorage.getItem(storageKey(repoKey));
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((rule) => rule && typeof rule.pattern === "string")
        .map((rule) => ({
          id: typeof rule.id === "string" ? rule.id : crypto.randomUUID(),
          pattern: rule.pattern,
          enabled: rule.enabled !== false,
        }));
    } catch {
      return [];
    }
  }

  function saveRules(repoKey, rules) {
    localStorage.setItem(storageKey(repoKey), JSON.stringify(rules));
  }

  function getViewedCounter() {
    const progress =
      document.querySelector("[class*='ViewedFileProgress-module__ProgressContainer']") ||
      Array.from(document.querySelectorAll("span, div")).find((element) => {
        return /^\s*\d+\s*\/\s*\d+\s+viewed\s*$/i.test(element.textContent || "");
      });

    if (progress) return progress;

    const screenReaderProgress = Array.from(document.querySelectorAll(".sr-only")).find((element) => {
      return /^\s*\d+\s+of\s+\d+\s+files\s+viewed\s*$/i.test(element.textContent || "");
    });

    if (screenReaderProgress) return screenReaderProgress;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();

    while (node) {
      if (
        /\b\d+\s*\/\s*\d+\s+viewed\b/i.test(node.textContent || "") ||
        /\b\d+\s+of\s+\d+\s+files\s+viewed\b/i.test(node.textContent || "")
      ) {
        const parent = node.parentElement;
        return parent ? parent.closest("div, span, li, nav, header") || parent : null;
      }
      node = walker.nextNode();
    }

    return null;
  }

  function getInsertionTarget(counter) {
    if (!counter) return null;

    return (
      counter.closest("[class*='PullRequestFilesToolbar-module__file-controls']") ||
      counter.closest("[style*='cursor: pointer']") ||
      counter.closest("[class*='PullRequestFilesToolbar-module__hide-viewed-progress-on-small']") ||
      counter.closest("div[class*='d-flex'], div[class*='flex'], div, span") ||
      counter
    );
  }

  function compileRules(rules) {
    return rules
      .filter((rule) => rule.enabled && rule.pattern.trim())
      .map((rule) => {
        try {
          return { rule, regex: new RegExp(rule.pattern) };
        } catch (error) {
          return { rule, error };
        }
      });
  }

  function getDiffSummaries() {
    const scripts = Array.from(document.querySelectorAll("script[data-target='react-app.embeddedData']"));

    for (const script of scripts) {
      try {
        const data = JSON.parse(script.textContent || "{}");
        const summaries = data?.payload?.pullRequestsChangesRoute?.diffSummaries;
        if (Array.isArray(summaries)) return summaries;
      } catch (error) {
        console.log("[GitHub View Marker] failed to parse embedded diff summaries", error);
      }
    }

    return [];
  }

  function getCsrfToken() {
    return (
      document.querySelector("meta[name='csrf-token']")?.getAttribute("content") ||
      document.querySelector("meta[name='csrf-token-for-file-review']")?.getAttribute("content") ||
      document.querySelector("input[name='authenticity_token']")?.value ||
      ""
    );
  }

  function getMetaContent(names) {
    for (const name of names) {
      const value =
        document.querySelector(`meta[name='${name}']`)?.getAttribute("content") ||
        document.querySelector(`meta[property='${name}']`)?.getAttribute("content");
      if (value) return value;
    }

    return "";
  }

  function getFetchNonce() {
    const metaNonce = getMetaContent(["fetch-nonce", "x-fetch-nonce", "github-fetch-nonce"]);
    if (metaNonce) return metaNonce;

    const nonceSource = Array.from(document.querySelectorAll("script"))
      .map((script) => script.textContent || "")
      .find((text) => /x-fetch-nonce|fetchNonce|fetch-nonce/i.test(text));
    const match = nonceSource?.match(/(?:x-fetch-nonce|fetchNonce|fetch-nonce)["']?\s*[:=]\s*["']([^"']+)/i);
    return match?.[1] || "";
  }

  function getGitHubClientVersion() {
    return getMetaContent(["github-client-version", "octolytics-dimension-client_version"]);
  }

  async function postFileReview(context, path) {
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "GitHub-Verified-Fetch": "true",
    };
    const csrfToken = getCsrfToken();
    if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
    const fetchNonce = getFetchNonce();
    if (fetchNonce) headers["X-Fetch-Nonce"] = fetchNonce;
    const clientVersion = getGitHubClientVersion();
    if (clientVersion) headers["X-GitHub-Client-Version"] = clientVersion;

    const response = await window.fetch(context.fileReviewPath, {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({ path, viewed: "viewed" }),
    });
    const json = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(json.error || `POST ${context.fileReviewPath} failed with ${response.status}`);
    }

    return json;
  }

  async function markMatchingFilesViaApi(context, rules, onProgress) {
    const entries = compileRules(rules);
    const compiled = entries.filter((entry) => entry.regex);
    const invalid = entries.filter((entry) => entry.error);
    const summaries = getDiffSummaries();
    if (summaries.length === 0) {
      throw new Error("Could not find GitHub embedded diffSummaries data.");
    }
    const matchedSummaries = summaries.filter((summary) => {
      return summary?.path && compiled.some(({ regex }) => regex.test(summary.path));
    });

    let marked = 0;
    let alreadyViewed = 0;
    let failed = 0;

    for (const summary of matchedSummaries) {
      if (summary.markedAsViewed) {
        alreadyViewed += 1;
        onProgress?.({ matched: matchedSummaries.length, marked, alreadyViewed, failed });
        continue;
      }

      try {
        await postFileReview(context, summary.path);
        marked += 1;
      } catch (error) {
        failed += 1;
        console.log("[GitHub View Marker] file_review POST failed", {
          path: summary.path,
          error,
        });
      }

      onProgress?.({ matched: matchedSummaries.length, marked, alreadyViewed, failed });
    }

    console.log("[GitHub View Marker] API mark result", {
      summaries: summaries.length,
      matched: matchedSummaries.length,
      marked,
      alreadyViewed,
      failed,
      invalidRules: invalid.length,
      sampleMatchedPaths: matchedSummaries.slice(0, 5).map((summary) => summary.path),
    });

    return {
      matched: matchedSummaries.length,
      marked,
      alreadyViewed,
      failed,
      invalid,
    };
  }


  function createRuleRow(context, rule, rules, rerender) {
    const row = document.createElement("div");
    row.className = "gvm-rule-row";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = rule.enabled;
    checkbox.setAttribute("aria-label", "Enable regex rule");
    checkbox.addEventListener("change", () => {
      rule.enabled = checkbox.checked;
      saveRules(context.repoKey, rules);
    });

    const pattern = document.createElement("code");
    pattern.textContent = rule.pattern;
    pattern.title = rule.pattern;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "gvm-icon-button";
    remove.textContent = "x";
    remove.title = "Remove regex";
    remove.addEventListener("click", () => {
      saveRules(
        context.repoKey,
        rules.filter((candidate) => candidate.id !== rule.id)
      );
      rerender();
    });

    row.append(checkbox, pattern, remove);
    return row;
  }

  function buildDropdown(root, context, options = {}) {
    const rules = loadRules(context.repoKey);
    const settings = loadSettings(context.repoKey);
    const panel = document.createElement("div");
    panel.className = "gvm-panel";
    panel.hidden = !options.open;

    const title = document.createElement("div");
    title.className = "gvm-title";
    title.textContent = context.repoKey;

    const list = document.createElement("div");
    list.className = "gvm-rule-list";

    const rerender = () => render({ keepPanelOpen: true });
    if (rules.length === 0) {
      const empty = document.createElement("div");
      empty.className = "gvm-empty";
      empty.textContent = "No regex patterns saved for this repository.";
      list.append(empty);
    } else {
      for (const rule of rules) {
        list.append(createRuleRow(context, rule, rules, rerender));
      }
    }

    const form = document.createElement("form");
    form.className = "gvm-form";
    form.addEventListener("click", (event) => {
      event.stopPropagation();
    });
    form.addEventListener("keydown", (event) => {
      event.stopPropagation();
    });

    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "Path regex, e.g. ^docs/|\\.md$";
    input.autocomplete = "off";

    const add = document.createElement("button");
    add.type = "submit";
    add.textContent = "Add";

    const status = document.createElement("div");
    status.className = "gvm-status";
    status.setAttribute("role", "status");

    const addRule = (event) => {
      console.log("[GitHub View Marker] add rule event", {
        type: event.type,
        repoKey: context.repoKey,
        value: input.value,
      });

      event.preventDefault();
      event.stopPropagation();

      const value = input.value.trim();
      if (!value) {
        console.log("[GitHub View Marker] add ignored: empty pattern");
        status.className = "gvm-status gvm-status-error";
        status.textContent = "Enter a regex pattern.";
        return;
      }

      try {
        new RegExp(value);
      } catch (error) {
        console.log("[GitHub View Marker] add failed: invalid regex", {
          pattern: value,
          message: error.message,
        });
        status.className = "gvm-status gvm-status-error";
        status.textContent = `Invalid regex: ${error.message}`;
        input.setCustomValidity(error.message);
        input.reportValidity();
        input.setCustomValidity("");
        return;
      }

      const nextRules = [
        ...rules,
        {
          id: crypto.randomUUID(),
          pattern: value,
          enabled: true,
        },
      ];

      console.log("[GitHub View Marker] saving regex rule", {
        repoKey: context.repoKey,
        pattern: value,
        ruleCount: nextRules.length,
      });

      saveRules(context.repoKey, nextRules);
      console.log("[GitHub View Marker] regex rule saved");
      rerender();
    };

    add.addEventListener("click", (event) => {
      console.log("[GitHub View Marker] add button click", {
        repoKey: context.repoKey,
        value: input.value,
      });
      event.stopPropagation();
    });
    form.addEventListener("submit", addRule);

    const autoLabel = document.createElement("label");
    autoLabel.className = "gvm-auto";

    const autoCheckbox = document.createElement("input");
    autoCheckbox.type = "checkbox";
    autoCheckbox.checked = settings.autoMark;
    autoCheckbox.addEventListener("change", () => {
      saveSettings(context.repoKey, { ...settings, autoMark: autoCheckbox.checked });
      if (autoCheckbox.checked) scheduleAutoMark(context);
    });

    const autoText = document.createElement("span");
    autoText.textContent = "Auto-mark matching paths on this repository";
    autoLabel.append(autoCheckbox, autoText);

    const run = document.createElement("button");
    run.type = "button";
    run.className = "gvm-run";
    run.textContent = "Mark matching files viewed";

    run.addEventListener("click", async () => {
      run.disabled = true;
      run.textContent = "Marking matching files...";
      status.className = "gvm-status";
      status.textContent = "Reading GitHub PR file metadata...";

      try {
        const rules = loadRules(context.repoKey);
        const result = await markMatchingFilesViaApi(context, rules, (progress) => {
          status.textContent = `${progress.marked} newly marked, ${progress.matched} matched. ${progress.alreadyViewed} already viewed.`;
        });
        const invalidText = result.invalid.length ? ` ${result.invalid.length} invalid regex ignored.` : "";
        const skippedText = result.alreadyViewed ? ` ${result.alreadyViewed} already viewed.` : "";
        const failedText = result.failed ? ` ${result.failed} failed.` : "";
        status.textContent = `${result.marked} newly marked, ${result.matched} matched.${skippedText}${failedText}${invalidText}`;
        if (result.marked > 0) {
          status.textContent += " Reloading GitHub view...";
          window.location.reload();
        }
      } catch (error) {
        console.log("[GitHub View Marker] API mark failed", error);
        status.className = "gvm-status gvm-status-error";
        status.textContent = error.message;
      } finally {
        run.disabled = false;
        run.textContent = "Mark matching files viewed";
      }
    });

    form.append(input, add);
    panel.append(title, list, form, autoLabel, run, status);
    root.append(panel);

    return panel;
  }

  function scheduleAutoMark(context) {
    clearTimeout(autoMarkTimer);
    autoMarkTimer = setTimeout(() => {
      if (!loadSettings(context.repoKey).autoMark) return;

      markMatchingFilesViaApi(context, loadRules(context.repoKey)).then((result) => {
        if (result.marked > 0) window.location.reload();
      }).catch((error) => {
        console.log("[GitHub View Marker] auto-mark failed", error);
      });
    }, AUTO_MARK_DEBOUNCE_MS);
  }

  function render(options = {}) {
    const context = getPullRequestContext();
    if (!context) {
      document.getElementById(ROOT_ID)?.remove();
      return;
    }

    const counter = getViewedCounter();
    const insertionTarget = getInsertionTarget(counter);
    if (!insertionTarget) return;

    document.getElementById(ROOT_ID)?.remove();

    const root = document.createElement("span");
    root.id = ROOT_ID;
    root.className = "gvm-root";
    root.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    const button = document.createElement("button");
    button.type = "button";
    button.className = "gvm-button";
    button.textContent = "Mark viewed";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");

    const panel = buildDropdown(root, context, { open: options.keepPanelOpen === true });
    button.setAttribute("aria-expanded", String(!panel.hidden));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", String(!panel.hidden));
    });

    root.prepend(button);
    insertionTarget.insertAdjacentElement("afterend", root);
    scheduleAutoMark(context);
  }

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(render, OBSERVER_DEBOUNCE_MS);
  }

  function start() {
    render();

    document.addEventListener("click", (event) => {
      const root = document.getElementById(ROOT_ID);
      if (!root || root.contains(event.target)) return;

      const panel = root.querySelector(".gvm-panel");
      const button = root.querySelector(".gvm-button");
      if (panel) panel.hidden = true;
      if (button) button.setAttribute("aria-expanded", "false");
    });

    observer?.disconnect();
    observer = new MutationObserver(() => {
      const context = getPullRequestContext();
      if (!context) return;
      if (!document.getElementById(ROOT_ID)) scheduleRender();
      scheduleAutoMark(context);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    let previousUrl = location.href;
    setInterval(() => {
      if (previousUrl !== location.href) {
        previousUrl = location.href;
        scheduleRender();
      }
    }, 500);
  }

  start();
})();
