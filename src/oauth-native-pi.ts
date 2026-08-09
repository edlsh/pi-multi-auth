import type {
	AuthEvent,
	AuthPrompt,
	OAuthAuth,
	OAuthCredential,
	ProviderAuthInteraction,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { githubCopilotProvider } from "@earendil-works/pi-ai/providers/github-copilot";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import {
	registerOAuthProvider,
	type OAuthCredentials,
	type OAuthLoginCallbacks,
	type OAuthProviderInterface,
} from "./oauth-compat.js";

function abortError(): Error {
	return new DOMException("OAuth login aborted", "AbortError");
}

async function withPromptCancellation(
	prompt: Promise<string>,
	signal: AbortSignal | undefined,
): Promise<string> {
	if (!signal) {
		return prompt;
	}
	if (signal.aborted) {
		throw abortError();
	}

	return new Promise<string>((resolve, reject) => {
		const onAbort = (): void => reject(abortError());
		signal.addEventListener("abort", onAbort, { once: true });
		prompt.then(resolve, reject).finally(() => {
			signal.removeEventListener("abort", onAbort);
		});
	});
}

function notifyLegacyCallbacks(callbacks: OAuthLoginCallbacks, event: AuthEvent): void {
	switch (event.type) {
		case "auth_url":
			callbacks.onAuth({ url: event.url, instructions: event.instructions });
			return;
		case "device_code":
			callbacks.onDeviceCode({
				userCode: event.userCode,
				verificationUri: event.verificationUri,
				...(event.intervalSeconds === undefined ? {} : { intervalSeconds: event.intervalSeconds }),
				...(event.expiresInSeconds === undefined ? {} : { expiresInSeconds: event.expiresInSeconds }),
			});
			return;
		case "progress":
			callbacks.onProgress?.(event.message);
			return;
		case "info": {
			const authLink = event.links?.[0];
			if (authLink) {
				callbacks.onAuth({ url: authLink.url, instructions: event.message });
			} else {
				callbacks.onProgress?.(event.message);
			}
		}
	}
}

async function promptLegacyCallbacks(
	callbacks: OAuthLoginCallbacks,
	prompt: AuthPrompt,
): Promise<string> {
	if (prompt.type === "select") {
		const selected = await callbacks.onSelect({
			message: prompt.message,
			options: prompt.options.map(({ id, label }) => ({ id, label })),
		});
		if (!selected) {
			throw new Error("OAuth login cancelled");
		}
		return selected;
	}

	const value = callbacks.onPrompt({
		message: prompt.message,
		placeholder: prompt.placeholder,
	});
	return withPromptCancellation(value, prompt.signal);
}

function createInteraction(callbacks: OAuthLoginCallbacks): ProviderAuthInteraction {
	return {
		signal: callbacks.signal ?? new AbortController().signal,
		prompt: (prompt) => promptLegacyCallbacks(callbacks, prompt),
		notify: (event) => notifyLegacyCallbacks(callbacks, event),
	};
}

function asNativeCredential(credentials: OAuthCredentials): OAuthCredential {
	return { type: "oauth", ...credentials };
}

export function createNativePiOAuthProvider(
	id: string,
	oauth: OAuthAuth,
): OAuthProviderInterface {
	return {
		id,
		name: oauth.name,
		login: (callbacks) => oauth.login(createInteraction(callbacks)),
		refreshToken: (credentials, signal = new AbortController().signal) =>
			oauth.refresh(asNativeCredential(credentials), signal),
		getApiKey: (credentials) => credentials.access,
	};
}

function requireNativeOAuth(id: string, oauth: OAuthAuth | undefined): OAuthAuth {
	if (!oauth) {
		throw new Error(`Pi provider ${id} does not expose OAuth authentication.`);
	}
	return oauth;
}

function getNativeOAuthProvider(id: string) {
	switch (id) {
		case "anthropic":
			return anthropicProvider();
		case "github-copilot":
			return githubCopilotProvider();
		case "openai-codex":
			return openaiCodexProvider();
		default:
			return undefined;
	}
}

export function registerNativePiOAuthProvider(id: string): boolean {
	const provider = getNativeOAuthProvider(id);
	if (!provider) {
		return false;
	}
	registerOAuthProvider(
		createNativePiOAuthProvider(
			provider.id,
			requireNativeOAuth(provider.id, provider.auth.oauth),
		),
	);
	return true;
}

export function registerNativePiOAuthProviders(
	hiddenProviders: ReadonlySet<string> = new Set(),
): void {
	for (const providerId of ["anthropic", "github-copilot", "openai-codex"]) {
		if (!hiddenProviders.has(providerId)) {
			registerNativePiOAuthProvider(providerId);
		}
	}
}
