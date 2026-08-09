import assert from "node:assert/strict";
import test from "node:test";
import type { OAuthAuth, OAuthCredential, Provider } from "@earendil-works/pi-ai";
import {
	getOAuthProvider,
	getOAuthProviders,
	resetOAuthProviders,
	type OAuthLoginCallbacks,
} from "../src/oauth-compat.js";
import {
	createNativePiOAuthProvider,
	registerNativePiOAuthProviders,
} from "../src/oauth-native-pi.js";
import { ProviderRegistry } from "../src/provider-registry.js";

function callbacks(overrides: Partial<OAuthLoginCallbacks> = {}): OAuthLoginCallbacks {
	return {
		onAuth: () => {},
		onDeviceCode: () => {},
		onPrompt: async () => "manual-code",
		onSelect: async () => "browser",
		...overrides,
	};
}

function credential(access = "access-token"): OAuthCredential {
	return {
		type: "oauth",
		access,
		refresh: "refresh-token",
		expires: Date.now() + 60_000,
	};
}

function nativeProvider(id: string, name: string): Provider {
	const oauth: OAuthAuth = {
		name,
		async login() {
			return credential();
		},
		async refresh(current) {
			return current;
		},
		async toAuth(current) {
			return { apiKey: current.access };
		},
	};
	return { id, name, auth: { oauth } } as Provider;
}

test("native Pi OAuth adapter forwards login prompts and status events", async () => {
	const authCalls: Array<{ url: string; instructions?: string }> = [];
	const deviceCalls: Array<{ userCode: string; verificationUri: string }> = [];
	const progressCalls: string[] = [];
	const promptCalls: string[] = [];
	const selectCalls: string[] = [];

	const oauth: OAuthAuth = {
		name: "Native OAuth",
		async login(interaction) {
			interaction.notify({
				type: "auth_url",
				url: "https://example.com/login",
				instructions: "Sign in",
			});
			interaction.notify({
				type: "device_code",
				userCode: "ABCD",
				verificationUri: "https://example.com/device",
			});
			interaction.notify({ type: "progress", message: "Waiting" });
			interaction.notify({ type: "info", message: "More info" });

			const method = await interaction.prompt({
				type: "select",
				message: "Choose a method",
				options: [{ id: "browser", label: "Browser" }],
			});
			const code = await interaction.prompt({
				type: "manual_code",
				message: "Paste code",
			});
			assert.equal(method, "browser");
			assert.equal(code, "manual-code");
			return credential();
		},
		async refresh(current) {
			return current;
		},
		async toAuth(current) {
			return { apiKey: current.access };
		},
	};

	const provider = createNativePiOAuthProvider("native", oauth);
	const result = await provider.login(callbacks({
		onAuth: (info) => authCalls.push(info),
		onDeviceCode: (info) => deviceCalls.push(info),
		onProgress: (message) => progressCalls.push(message),
		onPrompt: async (prompt) => {
			promptCalls.push(prompt.message);
			return "manual-code";
		},
		onSelect: async (prompt) => {
			selectCalls.push(prompt.message);
			return "browser";
		},
	}));

	assert.equal(result.access, "access-token");
	assert.deepEqual(authCalls, [{ url: "https://example.com/login", instructions: "Sign in" }]);
	assert.deepEqual(deviceCalls, [{ userCode: "ABCD", verificationUri: "https://example.com/device" }]);
	assert.deepEqual(progressCalls, ["Waiting", "More info"]);
	assert.deepEqual(selectCalls, ["Choose a method"]);
	assert.deepEqual(promptCalls, ["Paste code"]);
});

test("native Pi OAuth adapter refreshes with the supplied abort signal", async () => {
	const controller = new AbortController();
	let observedSignal: AbortSignal | undefined;
	const oauth: OAuthAuth = {
		name: "Native OAuth",
		async login() {
			return credential();
		},
		async refresh(current, signal) {
			observedSignal = signal;
			return { ...current, access: "refreshed" };
		},
		async toAuth(current) {
			return { apiKey: current.access };
		},
	};

	const provider = createNativePiOAuthProvider("native", oauth);
	const result = await provider.refreshToken(credential(), controller.signal);
	assert.equal(observedSignal, controller.signal);
	assert.equal(result.access, "refreshed");
	assert.equal(provider.getApiKey(result), "refreshed");
});

test("native Pi OAuth adapter cancels a pending modern prompt", async () => {
	const promptController = new AbortController();
	const oauth: OAuthAuth = {
		name: "Native OAuth",
		async login(interaction) {
			const pending = interaction.prompt({
				type: "manual_code",
				message: "Paste code",
				signal: promptController.signal,
			});
			promptController.abort();
			await pending;
			return credential();
		},
		async refresh(current) {
			return current;
		},
		async toAuth(current) {
			return { apiKey: current.access };
		},
	};

	const provider = createNativePiOAuthProvider("native", oauth);
	await assert.rejects(
		provider.login(callbacks({ onPrompt: () => new Promise(() => {}) })),
		(error: unknown) => error instanceof Error && error.name === "AbortError",
	);
});

test("registers Anthropic and OpenAI Codex native OAuth for multi-account login", () => {
	resetOAuthProviders();
	try {
		registerNativePiOAuthProviders([
			nativeProvider("anthropic", "Anthropic (Claude Pro/Max)"),
			nativeProvider("github-copilot", "GitHub Copilot"),
			nativeProvider("openai-codex", "OpenAI (ChatGPT Plus/Pro)"),
		]);
		const registry = new ProviderRegistry();

		assert.equal(registry.getProviderCapabilities("anthropic").supportsOAuth, true);
		assert.equal(registry.getProviderCapabilities("openai-codex").supportsOAuth, true);
		assert.equal(getOAuthProvider("anthropic")?.name, "Anthropic (Claude Pro/Max)");
		assert.equal(getOAuthProvider("openai-codex")?.name, "OpenAI (ChatGPT Plus/Pro)");
		assert.deepEqual(
			getOAuthProviders().map((provider) => provider.id).sort(),
			["anthropic", "github-copilot", "openai-codex"],
		);
	} finally {
		resetOAuthProviders();
	}
});
