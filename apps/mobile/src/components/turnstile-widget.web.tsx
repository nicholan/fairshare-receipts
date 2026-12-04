import { type ComponentRef, useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

export interface TurnstileWidgetProps {
	readonly siteKey: string;
	readonly resetKey: number;
	readonly onToken: (token: string | null) => void;
	readonly onError: (message: string) => void;
}

interface TurnstileRenderOptions {
	readonly sitekey: string;
	readonly theme?: "auto" | "light" | "dark";
	readonly callback?: (token: string) => void;
	readonly "expired-callback"?: () => void;
	readonly "error-callback"?: () => void;
}

interface TurnstileApi {
	render(container: HTMLElement, options: TurnstileRenderOptions): string;
	remove(widgetId: string): void;
}

declare global {
	interface Window {
		turnstile?: TurnstileApi;
	}
}

const SCRIPT_SRC =
	"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SCRIPT_SELECTOR =
	'script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]';
const LOAD_TIMEOUT_MS = 15_000;

let loader: Promise<TurnstileApi> | null = null;

/**
 * Cloudflare Turnstile is loaded explicitly so the widget can be rendered into
 * a known container and reset between attempts. The site key is public; the
 * secret belongs only in the Supabase dashboard.
 */
export function TurnstileWidget({
	siteKey,
	resetKey,
	onToken,
	onError,
}: TurnstileWidgetProps) {
	const containerRef = useRef<ComponentRef<typeof View> | null>(null);
	const onTokenRef = useRef(onToken);
	const onErrorRef = useRef(onError);

	useEffect(() => {
		onTokenRef.current = onToken;
	}, [onToken]);

	useEffect(() => {
		onErrorRef.current = onError;
	}, [onError]);

	useEffect(() => {
		// `resetKey` intentionally remounts the widget after a token is used.
		void resetKey;
		let cancelled = false;
		let widgetId: string | null = null;
		onTokenRef.current(null);

		void (async () => {
			try {
				const api = await loadTurnstile();
				if (cancelled) {
					return;
				}
				// react-native-web renders View as a DOM element. The cast is
				// confined to this web-only file.
				const element = containerRef.current as unknown as HTMLElement | null;
				if (element === null) {
					throw new Error("Turnstile container is unavailable");
				}
				widgetId = api.render(element, {
					sitekey: siteKey,
					theme: "auto",
					callback: (token) => onTokenRef.current(token),
					"expired-callback": () => onTokenRef.current(null),
					"error-callback": () =>
						onErrorRef.current("Human verification failed. Try again."),
				});
			} catch {
				if (!cancelled) {
					onErrorRef.current(
						"Human verification could not load. Check your connection and try again.",
					);
				}
			}
		})();

		return () => {
			cancelled = true;
			if (widgetId !== null) {
				try {
					window.turnstile?.remove(widgetId);
				} catch {
					// The widget may already have been removed by a reload.
				}
			}
		};
	}, [resetKey, siteKey]);

	return <View ref={containerRef} style={styles.widget} />;
}

function loadTurnstile(): Promise<TurnstileApi> {
	if (typeof window === "undefined") {
		return Promise.reject(new Error("Turnstile requires a browser"));
	}
	if (window.turnstile !== undefined) {
		return Promise.resolve(window.turnstile);
	}
	if (loader !== null) {
		return loader;
	}

	loader = new Promise<TurnstileApi>((resolve, reject) => {
		const existing = document.querySelector<HTMLScriptElement>(SCRIPT_SELECTOR);
		const script = existing ?? document.createElement("script");
		let settled = false;
		const startedAt = Date.now();

		const settle = () => {
			if (settled) {
				return;
			}
			if (window.turnstile !== undefined) {
				settled = true;
				resolve(window.turnstile);
				return;
			}
			if (Date.now() - startedAt >= LOAD_TIMEOUT_MS) {
				settled = true;
				reject(new Error("Turnstile did not initialize in time"));
			}
		};

		script.addEventListener("load", settle, { once: true });
		script.addEventListener(
			"error",
			() => {
				if (!settled) {
					settled = true;
					reject(new Error("Turnstile script failed to load"));
				}
			},
			{ once: true },
		);

		if (existing === null) {
			script.src = SCRIPT_SRC;
			script.async = true;
			script.defer = true;
			document.head.appendChild(script);
		}

		const poll = () => {
			if (settled) {
				return;
			}
			settle();
			if (!settled) {
				window.setTimeout(poll, 100);
			}
		};
		window.setTimeout(poll, 0);
	}).catch((error) => {
		loader = null;
		throw error;
	});

	return loader;
}

const styles = StyleSheet.create({
	widget: {
		minHeight: 65,
		alignSelf: "stretch",
	},
});
