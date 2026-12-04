import type { AuthTransport } from "@fairshare/shared";
import { Platform } from "react-native";

/**
 * Web relies on the API's HttpOnly `__Host-fairshare_session` cookie; native
 * stores the local session token in SecureStore and sends it as a bearer
 * token. The choice is explicit so a cookie request can never be mistaken for
 * a bearer request (ADR-0008).
 */
export const isWeb = Platform.OS === "web";

export const authTransport: AuthTransport = isWeb ? "cookie" : "bearer";
