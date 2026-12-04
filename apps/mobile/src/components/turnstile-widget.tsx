export interface TurnstileWidgetProps {
	readonly siteKey: string;
	readonly resetKey: number;
	readonly onToken: (token: string | null) => void;
	readonly onError: (message: string) => void;
}

/**
 * Native never renders an in-app Turnstile widget. The native CAPTCHA control
 * opens the web `/auth/captcha` page in the system browser instead, because a
 * WebView would add a native dependency and still need hostname allowlisting.
 */
export function TurnstileWidget(_props: TurnstileWidgetProps) {
	return null;
}
