# GitHub View Marker

Chrome extension that adds a `Mark viewed` dropdown next to the `0 / 93 viewed` counter on GitHub pull request file pages.

Rules and the auto-mark setting are stored in `localStorage` per repository, keyed by `owner/repo`. When a file path matches any enabled regex, the extension clicks that file's `Viewed` checkbox.

## Install locally

1. Open `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this project directory.

## Use

1. Open a GitHub PR `Files changed` page.
2. Click `Mark viewed` next to the viewed counter.
3. Add path regex rules such as:
   - `^docs/`
   - `\\.md$`
   - `^(package-lock\\.json|pnpm-lock\\.yaml)$`
4. Click `Mark matching files viewed`.
5. Enable `Auto-mark matching paths on this repository` to run the same matching automatically when the PR files page loads or updates.

Invalid regex patterns are rejected when adding a rule.
