# Playwright CLI browser extension for pi

pi extension that adds a `playwright_cli` tool backed by Playwright Agent CLI, with a safety gate so browser automation runs only when the user explicitly asks for browser/web actions.

## Features

- Registers `playwright_cli` tool in pi
- Supports common Playwright CLI commands (`open`, `goto`, `click`, `fill`, `snapshot`, `screenshot`, `close`, etc.)
- Uses `playwright-cli` first, falls back to `npx -y @playwright/cli@latest`
- Blocks browser tool execution unless the prompt clearly indicates browser intent
- Truncates large outputs (same limits as built-in tools)

## Tool behavior

- Allowed when user intent is explicit (examples: browser/navigateur/playwright/page/click/screenshot)
- Blocked otherwise, with a clear reason

## Installation

### 1) Place the extension folder in a pi extensions directory

Choose placement based on scope:

- Global scope (all projects): `~/.pi/agent/extensions/playwright-cli-browser`
- Project scope (current project only): `<project>/.pi/extensions/playwright-cli-browser`

### 2) Install dependencies

```bash
cd <chosen-extension-path>
npm install
```

### 3) Reload pi

In pi interactive mode:

```text
/reload
```

## Usage examples

- "Open a browser on https://playwright.dev"
- "Take a screenshot of the page"
- "Click on the search input and type Playwright"

## Troubleshooting

- `playwright-cli` not found: the extension automatically falls back to `npx @playwright/cli@latest`
- Tool blocked unexpectedly: make the browser intent explicit in your prompt
- No browser action visible: run `/reload` and retry
