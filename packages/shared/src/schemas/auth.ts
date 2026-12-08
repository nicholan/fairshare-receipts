import * as v from "valibot";

import { idSchema, isoTimestampSchema } from "./common";

/**
 * Request and response contracts for the local session API (ADR-0008).
 *
 * Supabase access tokens are accepted only by `POST /auth/exchange`; every
 * other request is authenticated with the local session. Web clients keep the
 * token in the HttpOnly cookie and native clients send it as a bearer token.
 */

export const principalKindSchema = v.picklist(["guest", "account"]);

export const authPrincipalSchema = v.object({
	id: idSchema,
	kind: principalKindSchema,
});

export const authSessionSchema = v.object({
	/** Idle expiry; activity extends it up to `absoluteExpiresAt`. */
	expiresAt: isoTimestampSchema,
	/** Hard lifetime cap that activity never extends. */
	absoluteExpiresAt: isoTimestampSchema,
});

export const authTransportSchema = v.picklist(["cookie", "bearer"]);

/** 32 random bytes as unpadded base64url. */
export const guestDeviceTokenSchema = v.pipe(
	v.string(),
	v.regex(
		/^[A-Za-z0-9_-]{43}$/,
		"Device token must be 43 base64url characters",
	),
);

export const guestDeviceTokenCreateResponseSchema = v.strictObject({
	token: guestDeviceTokenSchema,
	expiresAt: isoTimestampSchema,
});

export const guestDeviceLinkInputSchema = v.strictObject({
	token: guestDeviceTokenSchema,
	transport: authTransportSchema,
});

/**
 * Email input for the client magic-link flow. Supabase sends and verifies the
 * link; this schema only normalizes what the user typed so the client can give
 * immediate feedback. Server-side delivery still validates the address.
 */
export const magicLinkEmailSchema = v.pipe(
	v.string("Enter your email address"),
	v.trim(),
	v.toLowerCase(),
	v.maxLength(320, "Email is too long"),
	v.email("Enter a valid email address"),
);

export const authExchangeInputSchema = v.object({
	accessToken: v.pipe(
		v.string(),
		v.minLength(20, "Access token is required"),
		v.maxLength(8192, "Access token is too long"),
	),
	/** Web uses `cookie`; native uses `bearer`. There is no implicit default. */
	transport: authTransportSchema,
});

/** Memberships transferred when a signed-in account absorbs a guest principal. */
export const authMergeResultSchema = v.object({
	movedMemberIds: v.array(idSchema),
	conflictMemberIds: v.array(idSchema),
});

export const authExchangeResponseSchema = v.object({
	principal: authPrincipalSchema,
	session: authSessionSchema,
	/** Returned only for bearer transport; cookie transport stays HttpOnly. */
	token: v.optional(v.pipe(v.string(), v.minLength(1))),
	merge: v.optional(v.nullable(authMergeResultSchema)),
});

export const authSessionResponseSchema = v.object({
	principal: authPrincipalSchema,
	session: authSessionSchema,
});

/** Device/session management. Session ids are opaque but not secret. */
export const authSessionSummarySchema = v.strictObject({
	id: idSchema,
	createdAt: isoTimestampSchema,
	lastSeenAt: isoTimestampSchema,
	expiresAt: isoTimestampSchema,
	absoluteExpiresAt: isoTimestampSchema,
	current: v.boolean(),
});

export const authSessionListResponseSchema = v.strictObject({
	sessions: v.array(authSessionSummarySchema),
});

export const authSessionRevokeInputSchema = v.strictObject({
	sessionId: idSchema,
});

export const authSessionRevokeOthersResponseSchema = v.strictObject({
	revokedCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export type PrincipalKind = v.InferOutput<typeof principalKindSchema>;

export type AuthPrincipal = v.InferOutput<typeof authPrincipalSchema>;

export type AuthSession = v.InferOutput<typeof authSessionSchema>;

export type AuthTransport = v.InferOutput<typeof authTransportSchema>;

export type MagicLinkEmail = v.InferOutput<typeof magicLinkEmailSchema>;

export type AuthExchangeInput = v.InferOutput<typeof authExchangeInputSchema>;

export type AuthMergeResult = v.InferOutput<typeof authMergeResultSchema>;

export type AuthExchangeResponse = v.InferOutput<
	typeof authExchangeResponseSchema
>;

export type GuestDeviceTokenCreateResponse = v.InferOutput<
	typeof guestDeviceTokenCreateResponseSchema
>;

export type GuestDeviceLinkInput = v.InferOutput<
	typeof guestDeviceLinkInputSchema
>;

export type AuthSessionSummary = v.InferOutput<typeof authSessionSummarySchema>;

export type AuthSessionListResponse = v.InferOutput<
	typeof authSessionListResponseSchema
>;

export type AuthSessionRevokeInput = v.InferOutput<
	typeof authSessionRevokeInputSchema
>;

export type AuthSessionRevokeOthersResponse = v.InferOutput<
	typeof authSessionRevokeOthersResponseSchema
>;

export type AuthSessionResponse = v.InferOutput<
	typeof authSessionResponseSchema
>;
