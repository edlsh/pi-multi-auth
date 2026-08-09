import test from "node:test";
import assert from "node:assert/strict";
import { resetOAuthProviders } from "../src/oauth-compat.js";
import { ProviderRegistry } from "../src/provider-registry.js";

test.afterEach(() => {
	resetOAuthProviders();
});

test("provider registry restores extension-owned OAuth providers after registry resets", async () => {
	resetOAuthProviders();
	const registry = new ProviderRegistry();

	for (const providerId of ["qwen", "kimi-coding"] as const) {
		assert.equal(
			registry.getProviderCapabilities(providerId).supportsOAuth,
			true,
			`expected ${providerId} to support OAuth`,
		);
	}

	const availableProviders = new Set(
		registry.listAvailableOAuthProviders().map((provider) => provider.provider),
	);
	assert.equal(availableProviders.has("qwen"), true);
	assert.equal(availableProviders.has("kimi-coding"), true);

	const apiKeyProviders = await registry.listAvailableApiKeyProviders();
	assert.equal(apiKeyProviders.some((provider) => provider.provider === "kimi-coding"), true);
});
