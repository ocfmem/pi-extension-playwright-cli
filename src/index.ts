import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringEnum } from "@mariozechner/pi-ai";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import {
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_LINES,
	formatSize,
	isToolCallEventType,
	truncateTail,
	withFileMutationQueue,
} from "@mariozechner/pi-coding-agent";
import { Type, type Static } from "typebox";

const BROWSER_INTENT_PATTERN =
	/\b(browser|navigateur|playwright|web|site|url|page|open|ouvre|goto|clic|click|type|fill|press|snapshot|screenshot|capture|connexion|login)\b/i;

const BrowserCommand = StringEnum(
	[
		"open",
		"goto",
		"click",
		"dblclick",
		"type",
		"press",
		"fill",
		"drag",
		"hover",
		"select",
		"upload",
		"check",
		"uncheck",
		"snapshot",
		"screenshot",
		"eval",
		"dialog-accept",
		"dialog-dismiss",
		"resize",
		"list",
		"close",
		"close-all",
		"kill-all",
		"delete-data",
	] as const,
	{ description: "Playwright CLI command" },
);

const PlaywrightToolParameters = Type.Object({
	command: BrowserCommand,
	arguments: Type.Optional(
		Type.Array(Type.String({ description: "CLI argument value" }), {
			description: "Command arguments, one token per array item",
		}),
	),
	session: Type.Optional(Type.String({ description: "Session name (mapped to -s=<name>)" })),
	headed: Type.Optional(Type.Boolean({ description: "Use headed mode (open only)" })),
	persistent: Type.Optional(Type.Boolean({ description: "Persist browser profile data (open only)" })),
	browser: Type.Optional(
		StringEnum(["chromium", "firefox", "webkit"] as const, {
			description: "Browser engine (open only)",
		}),
	),
	config: Type.Optional(Type.String({ description: "Config file path (open only)" })),
	timeoutMs: Type.Optional(Type.Number({ minimum: 1000, maximum: 300000 })),
});

type PlaywrightToolParams = Static<typeof PlaywrightToolParameters>;

interface PlaywrightToolDetails {
	cli: string;
	args: string[];
	exitCode: number;
	outputPath?: string;
}

function isBrowserIntent(prompt: string): boolean {
	return BROWSER_INTENT_PATTERN.test(prompt);
}

function buildPlaywrightArgs(params: PlaywrightToolParams): string[] {
	const args: string[] = [];

	if (params.session?.trim()) {
		args.push(`-s=${params.session.trim()}`);
	}

	args.push(params.command);

	if (params.arguments && params.arguments.length > 0) {
		args.push(...params.arguments);
	}

	if (params.command === "open") {
		if (params.headed) args.push("--headed");
		if (params.persistent) args.push("--persistent");
		if (params.browser) args.push(`--browser=${params.browser}`);
		if (params.config?.trim()) args.push(`--config=${params.config.trim()}`);
	}

	return args;
}

async function runWithFallback(pi: ExtensionAPI, args: string[], timeoutMs?: number) {
	const timeout = timeoutMs && timeoutMs > 0 ? timeoutMs : undefined;

	try {
		const result = await pi.exec("playwright-cli", args, { timeout });
		if (result.code === 127) {
			const fallback = await pi.exec("npx", ["-y", "@playwright/cli@latest", ...args], { timeout });
			return { cli: "npx @playwright/cli@latest", result: fallback };
		}
		return { cli: "playwright-cli", result };
	} catch {
		const fallback = await pi.exec("npx", ["-y", "@playwright/cli@latest", ...args], { timeout });
		return { cli: "npx @playwright/cli@latest", result: fallback };
	}
}

export default function (pi: ExtensionAPI) {
	let browserAllowedForTurn = false;

	pi.on("before_agent_start", (event) => {
		browserAllowedForTurn = isBrowserIntent(event.prompt);
	});

	pi.on("agent_end", () => {
		browserAllowedForTurn = false;
	});

	pi.on("tool_call", (event) => {
		if (!isToolCallEventType("playwright_cli", event)) return;
		if (browserAllowedForTurn) return;
		return {
			block: true,
			reason:
				"Blocked by playwright-cli-browser extension: ask explicitly for a browser action in chat (e.g. mention browser, navigateur, playwright, click, screenshot, page).",
		};
	});

	pi.registerTool({
		name: "playwright_cli",
		label: "Playwright CLI",
		description: `Execute browser actions through Playwright CLI. Output is truncated to ${DEFAULT_MAX_LINES} lines or ${formatSize(DEFAULT_MAX_BYTES)}.`,
		promptSnippet: "Run browser actions with Playwright CLI for explicit user web automation requests.",
		promptGuidelines: [
			"Use playwright_cli only when the user explicitly asks for browser/web page actions.",
		],
		parameters: PlaywrightToolParameters,
		async execute(_toolCallId, params) {
			const args = buildPlaywrightArgs(params);
			const { cli, result } = await runWithFallback(pi, args, params.timeoutMs);

			const outputParts: string[] = [];
			if (result.stdout.trim()) outputParts.push(result.stdout.trimEnd());
			if (result.stderr.trim()) outputParts.push(result.stderr.trimEnd());
			const rawOutput = outputParts.join("\n").trim();

			if (result.code !== 0) {
				const message = rawOutput || `Command failed with exit code ${result.code}.`;
				throw new Error(message);
			}

			let text = rawOutput || `${cli} ${args.join(" ")} completed successfully.`;
			const truncation = truncateTail(text, {
				maxLines: DEFAULT_MAX_LINES,
				maxBytes: DEFAULT_MAX_BYTES,
			});
			text = truncation.content;

			let outputPath: string | undefined;
			if (truncation.truncated) {
				const dir = await mkdtemp(join(tmpdir(), "pi-playwright-cli-"));
				outputPath = join(dir, "output.txt");
				await withFileMutationQueue(outputPath, async () => {
					await writeFile(outputPath!, rawOutput, "utf8");
				});
				text += `\n\n[Output truncated: showing ${truncation.outputLines} of ${truncation.totalLines} lines (${formatSize(truncation.outputBytes)} of ${formatSize(truncation.totalBytes)}). Full output saved to: ${outputPath}]`;
			}

			const details: PlaywrightToolDetails = {
				cli,
				args,
				exitCode: result.code,
				outputPath,
			};

			return {
				content: [{ type: "text", text }],
				details,
			};
		},
	});
}
