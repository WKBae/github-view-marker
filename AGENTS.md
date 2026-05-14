# AGENTS.md

## Project

This is a Chrome Manifest V3 extension for GitHub pull request file pages. It adds a `Mark viewed` dropdown next to GitHub's `0 / N viewed` progress control and lets the user store repository-specific regex rules in `localStorage`.

The extension is intentionally small and dependency-free:

- `manifest.json`: Chrome extension manifest.
- `content.js`: main content script.
- `styles.css`: dropdown/button styles.
- `README.md`: user install/use instructions.
- `Makefile`: validation and packaging.

## Important Behavior

Rules are stored per repository:

- Rules key: `github-view-marker:v1:${owner}/${repo}`
- Settings key: `github-view-marker:settings:v1:${owner}/${repo}`

The extension reads GitHub's embedded React data:

```html
<script type="application/json" data-target="react-app.embeddedData">...</script>
```

Expected path:

```js
payload.pullRequestsChangesRoute.diffSummaries
```

Each summary has fields such as:

```js
{
  path: "app/example.go",
  markedAsViewed: false
}
```

Do not rely on the visible PR file DOM for file enumeration. GitHub's new PR files view is virtualized, so the full file list is not rendered.

## Marking Files Viewed

For each regex-matching unviewed path, call GitHub's file review endpoint:

```http
POST /{owner}/{repo}/pull/{pull}/file_review
Accept: application/json
Content-Type: application/json
GitHub-Verified-Fetch: true

{"path":"path/to/file","viewed":"viewed"}
```

GitHub's own React request has also been observed sending these headers:

```http
GitHub-Is-React: true
X-Requested-With: XMLHttpRequest
```

They were intentionally removed from this extension because the request works without them. Keep this note so future maintainers know the omission is deliberate, not an accidental mismatch with GitHub's original request shape.

`content.js` runs in the page `MAIN` world:

```json
"world": "MAIN"
```

This matters because GitHub patches `window.fetch` to maintain `X-Fetch-Nonce`. Use `window.fetch`, not extension-isolated fetch. The code also attempts to provide headers such as `X-Fetch-Nonce` and `X-GitHub-Client-Version` from page metadata when available.

On successful API updates, do not manually mutate GitHub's visible DOM or React state. Reload the page so GitHub's React app rehydrates from the server state and both the file view and progress UI reflect the updates.

## UI Notes

- Button label is `Mark viewed`.
- The dropdown must be inserted outside GitHub's `cursor: pointer` viewed-progress wrapper; otherwise form clicks bubble to GitHub's progress control.
- Adding/removing rules should keep the dropdown open.
- Invalid regex errors should be visible inside the panel, not only in the console.

## Validation

Run:

```sh
make check
```

This performs:

```sh
node --check content.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8'))"
```

Package for distribution:

```sh
make zip
```

Output:

```text
dist/github-view-marker.zip
```

Clean build artifacts:

```sh
make clean
```

## Cautions

- Do not add dependencies unless there is a clear need.
- Do not switch back to DOM-based file scanning as the primary mechanism.
- Do not manually edit GitHub progress counters, file buttons, or React internals to fake state changes.
- If GitHub changes embedded data shape, prefer finding the new embedded file summary source over scrolling the virtualized list.
