import { sql } from "drizzle-orm";
import {
	type AnySQLiteColumn,
	check,
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * D1 / SQLite schema for FairShare Receipts.
 *
 * Amounts are integer cents of the single supported currency, EUR (ADR-0006).
 * The `currency` check is a database-level backstop: shared Valibot schemas
 * reject non-EUR values first, but a bad write must not bypass them.
 *
 * Identity follows ADR-0007 and ADR-0008: every participant is a principal
 * (guest or account), a Supabase subject maps to a principal through
 * `auth_identities`, and local hashed sessions are the only credentials the
 * domain API accepts. `trip_members.principal_id` links a membership to its
 * owning principal. The column is nullable only so migration `0001` can
 * backfill existing local rows; every new membership sets it.
 */

export const principals = sqliteTable(
	"principals",
	{
		id: text("id").primaryKey(),
		kind: text("kind", { enum: ["guest", "account"] }).notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		/** Set when the account is deleted; the row is anonymized before removal. */
		deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		check("principals_kind_valid", sql`${table.kind} IN ('guest', 'account')`),
	],
);

export const accounts = sqliteTable("accounts", {
	principalId: text("principal_id")
		.primaryKey()
		.references(() => principals.id, { onDelete: "cascade" }),
	/** Display/contact only; Supabase remains the credential source. */
	email: text("email"),
	emailVerifiedAt: integer("email_verified_at", { mode: "timestamp_ms" }),
	createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const authIdentities = sqliteTable(
	"auth_identities",
	{
		id: text("id").primaryKey(),
		principalId: text("principal_id")
			.notNull()
			.references(() => principals.id, { onDelete: "cascade" }),
		provider: text("provider").notNull(),
		subject: text("subject").notNull(),
		email: text("email"),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		/**
		 * Tombstone after account deletion. The exchange endpoint must reject an
		 * identity with a non-null value instead of creating a new principal.
		 */
		deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		uniqueIndex("auth_identities_provider_subject_unique").on(
			table.provider,
			table.subject,
		),
		index("auth_identities_principal_id_idx").on(table.principalId),
	],
);

export const sessions = sqliteTable(
	"sessions",
	{
		id: text("id").primaryKey(),
		principalId: text("principal_id")
			.notNull()
			.references(() => principals.id, { onDelete: "cascade" }),
		/** SHA-256 of the opaque token; the raw token exists only on the client. */
		tokenHash: text("token_hash").notNull(),
		/**
		 * Supabase auth session id. When Phase 0 confirms it is stable across
		 * token refresh, it makes `/auth/exchange` idempotent per Supabase session.
		 */
		supabaseSessionId: text("supabase_session_id"),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
		/** Idle expiry; extended at most once per day while the session is active. */
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		/** Hard cap independent of activity. */
		absoluteExpiresAt: integer("absolute_expires_at", {
			mode: "timestamp_ms",
		}).notNull(),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		/**
		 * A remote sign-out is durable: exchange must not recreate a local
		 * session from the same Supabase session id.
		 */
		revokedRemotely: integer("revoked_remotely", { mode: "boolean" })
			.notNull()
			.default(false),
	},
	(table) => [
		uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
		uniqueIndex("sessions_principal_supabase_session_unique").on(
			table.principalId,
			table.supabaseSessionId,
		),
		index("sessions_principal_id_idx").on(table.principalId),
		index("sessions_expires_at_idx").on(table.expiresAt),
	],
);

/**
 * Durable fixed-window counters for abuse-prone endpoints (ADR-0008).
 *
 * `key` is a hash of the rate-limit scope and caller identifier, so raw IP
 * addresses are never stored. Rows are disposable and may be deleted once the
 * window has passed; sessions and identity rows are authoritative.
 */
export const rateLimits = sqliteTable(
	"rate_limits",
	{
		key: text("key").primaryKey(),
		windowStart: integer("window_start", { mode: "timestamp_ms" }).notNull(),
		count: integer("count").notNull(),
	},
	(table) => [
		index("rate_limits_window_start_idx").on(table.windowStart),
		check("rate_limits_count_positive", sql`${table.count} > 0`),
	],
);

/**
 * Audit and idempotency record for guest → account membership transfer. The
 * composite primary key makes a retried exchange a no-op instead of duplicating
 * memberships.
 */
export const principalMerges = sqliteTable(
	"principal_merges",
	{
		guestPrincipalId: text("guest_principal_id")
			.notNull()
			.references(() => principals.id, { onDelete: "cascade" }),
		accountPrincipalId: text("account_principal_id")
			.notNull()
			.references(() => principals.id, { onDelete: "cascade" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.guestPrincipalId, table.accountPrincipalId] }),
		check(
			"principal_merges_distinct",
			sql`${table.guestPrincipalId} <> ${table.accountPrincipalId}`,
		),
	],
);

export const trips = sqliteTable(
	"trips",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		/** Must match SUPPORTED_CURRENCY_CODE in @fairshare/shared (ADR-0006). */
		currency: text("currency", { enum: ["EUR"] }).notNull(),
		joinCode: text("join_code").notNull(),
		/** Null for rows created before join-code expiry existed. */
		joinCodeExpiresAt: integer("join_code_expires_at", {
			mode: "timestamp_ms",
		}),
		/** Per-code failure limiter (ADR-0007 2026-12-02 amendment). */
		joinCodeFailedAttempts: integer("join_code_failed_attempts")
			.notNull()
			.default(0),
		joinCodeLockedUntil: integer("join_code_locked_until", {
			mode: "timestamp_ms",
		}),
		/**
		 * Who may remove another member's claims (ADR-0012). Hosts can always
		 * moderate; the receipt creator is included only in the second mode.
		 */
		claimModerationMode: text("claim_moderation_mode", {
			enum: ["host_only", "host_and_receipt_creator"],
		})
			.notNull()
			.default("host_only"),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		uniqueIndex("trips_join_code_unique").on(table.joinCode),
		check("trips_currency_eur", sql`${table.currency} = 'EUR'`),
	],
);

export const tripMembers = sqliteTable(
	"trip_members",
	{
		id: text("id").primaryKey(),
		tripId: text("trip_id")
			.notNull()
			.references(() => trips.id, { onDelete: "cascade" }),
		/**
		 * Nullable only for pre-migration rows; the identity migration backfills
		 * them and the query layer always sets this for new memberships.
		 */
		principalId: text("principal_id").references(() => principals.id, {
			onDelete: "restrict",
		}),
		displayName: text("display_name").notNull(),
		isHost: integer("is_host", { mode: "boolean" }).notNull().default(false),
		joinedAt: integer("joined_at", { mode: "timestamp_ms" }).notNull(),
		/** Set when a member leaves or is removed; the row is retained for history. */
		removedAt: integer("removed_at", { mode: "timestamp_ms" }),
		/** Set when a guest membership conflicts with an existing account membership. */
		mergedIntoMemberId: text("merged_into_member_id").references(
			(): AnySQLiteColumn => tripMembers.id,
			{ onDelete: "set null" },
		),
		/**
		 * Host-created placeholder: the row has a non-authenticating guest
		 * principal and awaits a host-approved or invite-token link (ADR-0013).
		 */
		placeholder: integer("placeholder", { mode: "boolean" })
			.notNull()
			.default(false),
	},
	(table) => [
		index("trip_members_trip_id_idx").on(table.tripId),
		index("trip_members_principal_id_idx").on(table.principalId),
		index("trip_members_trip_placeholder_idx").on(
			table.tripId,
			table.placeholder,
		),
		uniqueIndex("trip_members_trip_principal_unique").on(
			table.tripId,
			table.principalId,
		),
	],
);

export const receipts = sqliteTable(
	"receipts",
	{
		id: text("id").primaryKey(),
		tripId: text("trip_id")
			.notNull()
			.references(() => trips.id, { onDelete: "cascade" }),
		/**
		 * The member who created the receipt (ADR-0012). Nullable only for
		 * legacy rows; a null creator grants no creator authority.
		 */
		createdByMemberId: text("created_by_member_id").references(
			() => tripMembers.id,
			{ onDelete: "restrict" },
		),
		merchant: text("merchant"),
		/** Date or timestamp as printed on the receipt, not a database time. */
		purchasedAt: text("purchased_at"),
		/** R2 object key; null until the upload flow lands. */
		imageKey: text("image_key"),
		taxCents: integer("tax_cents").notNull().default(0),
		tipCents: integer("tip_cents").notNull().default(0),
		serviceChargeCents: integer("service_charge_cents").notNull().default(0),
		discountCents: integer("discount_cents").notNull().default(0),
		totalCents: integer("total_cents").notNull(),
		/**
		 * Null until a user has reviewed and confirmed the extracted data.
		 * Only confirmed receipts may feed collaborative allocation (ADR-0005).
		 */
		confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		index("receipts_trip_id_idx").on(table.tripId),
		check(
			"receipts_amounts_non_negative",
			sql`${table.taxCents} >= 0 AND ${table.tipCents} >= 0 AND ${table.serviceChargeCents} >= 0 AND ${table.discountCents} >= 0 AND ${table.totalCents} >= 0`,
		),
	],
);

/**
 * Private receipt-image scans (ADR-0017). The image lives in R2; only the
 * server-generated key and safe metadata live in D1. Raw OCR responses and
 * normalized observations also live in R2 so parser changes can be evaluated
 * without paying for OCR again. The uploader is the only member allowed to
 * process a scan; failed scans may be retried explicitly.
 */
export const receiptScans = sqliteTable(
	"receipt_scans",
	{
		id: text("id").primaryKey(),
		tripId: text("trip_id")
			.notNull()
			.references(() => trips.id, { onDelete: "cascade" }),
		createdByMemberId: text("created_by_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		/** Set once a reviewed scan is attached to a receipt (future slice). */
		receiptId: text("receipt_id").references(() => receipts.id, {
			onDelete: "set null",
		}),
		imageKey: text("image_key").notNull(),
		imageContentType: text("image_content_type", {
			enum: ["image/jpeg", "image/png", "image/webp"],
		}).notNull(),
		imageByteSize: integer("image_byte_size").notNull(),
		imageSha256: text("image_sha256").notNull(),
		status: text("status", {
			enum: ["uploaded", "processing", "succeeded", "failed"],
		})
			.notNull()
			.default("uploaded"),
		provider: text("provider"),
		providerVersion: text("provider_version"),
		providerModel: text("provider_model"),
		rawResponseKey: text("raw_response_key"),
		observationsKey: text("observations_key"),
		errorCode: text("error_code"),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		uniqueIndex("receipt_scans_image_key_unique").on(table.imageKey),
		index("receipt_scans_trip_id_idx").on(table.tripId),
		index("receipt_scans_created_by_member_id_idx").on(table.createdByMemberId),
		index("receipt_scans_receipt_id_idx").on(table.receiptId),
		check(
			"receipt_scans_status_valid",
			sql`${table.status} IN ('uploaded', 'processing', 'succeeded', 'failed')`,
		),
		check(
			"receipt_scans_content_type_valid",
			sql`${table.imageContentType} IN ('image/jpeg', 'image/png', 'image/webp')`,
		),
		check(
			"receipt_scans_image_byte_size_positive",
			sql`${table.imageByteSize} > 0`,
		),
		check(
			"receipt_scans_failed_has_error",
			sql`${table.status} <> 'failed' OR ${table.errorCode} IS NOT NULL`,
		),
		check(
			"receipt_scans_succeeded_has_artifacts",
			sql`${table.status} <> 'succeeded' OR (${table.rawResponseKey} IS NOT NULL AND ${table.observationsKey} IS NOT NULL)`,
		),
	],
);

/**
 * One or more payers for a receipt (ADR-0012). The composite primary key makes
 * a member appear at most once, and every stored amount is positive. SQLite
 * cannot constrain the sum across rows, so the API service must verify that the
 * shares equal `receipts.total_cents` before the receipt is financially usable.
 * Member references restrict instead of cascade because payment attribution is
 * financial history.
 */
export const receiptPaymentShares = sqliteTable(
	"receipt_payment_shares",
	{
		receiptId: text("receipt_id")
			.notNull()
			.references(() => receipts.id, { onDelete: "cascade" }),
		memberId: text("member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		amountCents: integer("amount_cents").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.receiptId, table.memberId] }),
		index("receipt_payment_shares_member_id_idx").on(table.memberId),
		check(
			"receipt_payment_shares_amount_positive",
			sql`${table.amountCents} > 0`,
		),
	],
);

export const receiptItems = sqliteTable(
	"receipt_items",
	{
		id: text("id").primaryKey(),
		receiptId: text("receipt_id")
			.notNull()
			.references(() => receipts.id, { onDelete: "cascade" }),
		description: text("description").notNull(),
		/** Not money: quantities may be fractional (for example 0.5 kg). */
		quantity: real("quantity").notNull().default(1),
		unitPriceCents: integer("unit_price_cents").notNull(),
		totalCents: integer("total_cents").notNull(),
		sortOrder: integer("sort_order").notNull().default(0),
	},
	(table) => [
		index("receipt_items_receipt_id_idx").on(table.receiptId),
		check(
			"receipt_items_amounts_non_negative",
			sql`${table.unitPriceCents} >= 0 AND ${table.totalCents} >= 0`,
		),
		check(
			"receipt_items_quantity_range",
			sql`${table.quantity} >= 0 AND ${table.quantity} <= 999`,
		),
	],
);

/**
 * The API must verify that `item_id` and `member_id` resolve to the same trip.
 * SQLite cannot express that composite invariant without denormalizing trip_id
 * onto receipts/items, so this is a query-layer authorization rule.
 *
 * This table is the current active claim set. Self-service unclaims and
 * moderation removals delete the row and append an `item_claim_events` record
 * in the same D1 batch (ADR-0012).
 */
export const itemClaims = sqliteTable(
	"item_claims",
	{
		itemId: text("item_id")
			.notNull()
			.references(() => receiptItems.id, { onDelete: "cascade" }),
		memberId: text("member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "cascade" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.itemId, table.memberId] }),
		index("item_claims_member_id_idx").on(table.memberId),
	],
);

/**
 * Append-only claim history (ADR-0012). A `claimed` event records the claimant
 * and actor; `unclaimed` and `moderated_removed` record who removed the claim.
 * Events are written with the state change and are never updated or deleted by
 * application code. Member references restrict because this is financial
 * history.
 */
export const itemClaimEvents = sqliteTable(
	"item_claim_events",
	{
		id: text("id").primaryKey(),
		itemId: text("item_id")
			.notNull()
			.references(() => receiptItems.id, { onDelete: "cascade" }),
		memberId: text("member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		action: text("action", {
			enum: ["claimed", "unclaimed", "moderated_removed"],
		}).notNull(),
		actorMemberId: text("actor_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		index("item_claim_events_item_id_idx").on(table.itemId),
		index("item_claim_events_member_id_idx").on(table.memberId),
		check(
			"item_claim_events_action_valid",
			sql`${table.action} IN ('claimed', 'unclaimed', 'moderated_removed')`,
		),
	],
);

/**
 * Single-use, high-entropy invitations for one placeholder member. Only the
 * SHA-256 hash is stored; the raw token is returned to the host once.
 */
export const memberInvites = sqliteTable(
	"member_invites",
	{
		id: text("id").primaryKey(),
		tripId: text("trip_id")
			.notNull()
			.references(() => trips.id, { onDelete: "cascade" }),
		memberId: text("member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "cascade" }),
		codeHash: text("code_hash").notNull(),
		createdByMemberId: text("created_by_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		usedAt: integer("used_at", { mode: "timestamp_ms" }),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		uniqueIndex("member_invites_code_hash_unique").on(table.codeHash),
		index("member_invites_member_id_idx").on(table.memberId),
		index("member_invites_trip_id_idx").on(table.tripId),
	],
);

/** Host decisions for generic join-code requests to claim a placeholder. */
export const memberLinkRequests = sqliteTable(
	"member_link_requests",
	{
		id: text("id").primaryKey(),
		tripId: text("trip_id")
			.notNull()
			.references(() => trips.id, { onDelete: "cascade" }),
		placeholderMemberId: text("placeholder_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "cascade" }),
		requesterMemberId: text("requester_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "cascade" }),
		status: text("status", {
			enum: ["pending", "approved", "denied"],
		})
			.notNull()
			.default("pending"),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
		resolvedByMemberId: text("resolved_by_member_id").references(
			() => tripMembers.id,
			{ onDelete: "set null" },
		),
	},
	(table) => [
		index("member_link_requests_trip_status_idx").on(
			table.tripId,
			table.status,
		),
		check(
			"member_link_requests_status_valid",
			sql`${table.status} IN ('pending', 'approved', 'denied')`,
		),
		check(
			"member_link_requests_distinct_members",
			sql`${table.placeholderMemberId} <> ${table.requesterMemberId}`,
		),
	],
);

/** Append-only record of a placeholder/orphan membership being linked. */
export const memberLinkEvents = sqliteTable(
	"member_link_events",
	{
		id: text("id").primaryKey(),
		tripId: text("trip_id")
			.notNull()
			.references(() => trips.id, { onDelete: "cascade" }),
		sourceMemberId: text("source_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		targetMemberId: text("target_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		actorMemberId: text("actor_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		kind: text("kind", { enum: ["invite", "approval", "recovery"] }).notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		index("member_link_events_trip_id_idx").on(table.tripId),
		index("member_link_events_source_member_id_idx").on(table.sourceMemberId),
		check(
			"member_link_events_kind_valid",
			sql`${table.kind} IN ('invite', 'approval', 'recovery')`,
		),
	],
);

/**
 * One-time credentials that let an existing guest device add another device to
 * the same guest principal. Only the hash is stored; redemption issues a new
 * local session for the same principal.
 */
export const guestDeviceTokens = sqliteTable(
	"guest_device_tokens",
	{
		id: text("id").primaryKey(),
		principalId: text("principal_id")
			.notNull()
			.references(() => principals.id, { onDelete: "cascade" }),
		tokenHash: text("token_hash").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		usedAt: integer("used_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		uniqueIndex("guest_device_tokens_hash_unique").on(table.tokenHash),
		index("guest_device_tokens_principal_id_idx").on(table.principalId),
	],
);

/**
 * Account-scoped snapshots of the local quick-split calculator. `payload`
 * stores the validated input and computed per-person shares so history stays
 * stable even if the calculator's allocation rules change later.
 */
export const quickSplits = sqliteTable(
	"quick_splits",
	{
		id: text("id").primaryKey(),
		ownerPrincipalId: text("owner_principal_id")
			.notNull()
			.references(() => principals.id, { onDelete: "cascade" }),
		title: text("title").notNull(),
		currency: text("currency").notNull().default("EUR"),
		totalCents: integer("total_cents").notNull(),
		participantCount: integer("participant_count").notNull(),
		itemCount: integer("item_count").notNull(),
		payload: text("payload").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		index("quick_splits_owner_created_idx").on(
			table.ownerPrincipalId,
			table.createdAt,
		),
		check("quick_splits_total_non_negative", sql`${table.totalCents} >= 0`),
		check(
			"quick_splits_counts_positive",
			sql`${table.participantCount} > 0 AND ${table.itemCount} > 0`,
		),
		check("quick_splits_currency_eur", sql`${table.currency} = 'EUR'`),
	],
);

/**
 * The API must verify that both members and `trip_id` refer to the same trip;
 * the foreign keys alone do not encode that composite relationship.
 */
export const settlements = sqliteTable(
	"settlements",
	{
		id: text("id").primaryKey(),
		tripId: text("trip_id")
			.notNull()
			.references(() => trips.id, { onDelete: "cascade" }),
		/**
		 * Member references restrict instead of cascade: settlement history is
		 * financial history and must not disappear with a member row (ADR-0007).
		 */
		fromMemberId: text("from_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		toMemberId: text("to_member_id")
			.notNull()
			.references(() => tripMembers.id, { onDelete: "restrict" }),
		amountCents: integer("amount_cents").notNull(),
		recordedAt: integer("recorded_at", { mode: "timestamp_ms" }).notNull(),
		/**
		 * The member who recorded the payment. Nullable for rows written before
		 * ADR-0016; new writes always set it. Restrict keeps the audit history.
		 */
		createdByMemberId: text("created_by_member_id").references(
			() => tripMembers.id,
			{ onDelete: "restrict" },
		),
		/**
		 * Soft void (ADR-0016). The row is never deleted or edited; a voided
		 * settlement stays in history and is excluded from balance netting.
		 */
		voidedAt: integer("voided_at", { mode: "timestamp_ms" }),
		voidedByMemberId: text("voided_by_member_id").references(
			() => tripMembers.id,
			{ onDelete: "restrict" },
		),
	},
	(table) => [
		index("settlements_trip_id_idx").on(table.tripId),
		check("settlements_amount_positive", sql`${table.amountCents} > 0`),
		check(
			"settlements_members_differ",
			sql`${table.fromMemberId} <> ${table.toMemberId}`,
		),
	],
);

export type Principal = typeof principals.$inferSelect;
export type NewPrincipal = typeof principals.$inferInsert;

export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;

export type AuthIdentity = typeof authIdentities.$inferSelect;
export type NewAuthIdentity = typeof authIdentities.$inferInsert;

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export type RateLimit = typeof rateLimits.$inferSelect;
export type NewRateLimit = typeof rateLimits.$inferInsert;

export type PrincipalMerge = typeof principalMerges.$inferSelect;
export type NewPrincipalMerge = typeof principalMerges.$inferInsert;

export type Trip = typeof trips.$inferSelect;
export type NewTrip = typeof trips.$inferInsert;

export type TripMember = typeof tripMembers.$inferSelect;
export type NewTripMember = typeof tripMembers.$inferInsert;

export type Receipt = typeof receipts.$inferSelect;
export type NewReceipt = typeof receipts.$inferInsert;

export type ReceiptScan = typeof receiptScans.$inferSelect;
export type NewReceiptScan = typeof receiptScans.$inferInsert;

export type ReceiptPaymentShare = typeof receiptPaymentShares.$inferSelect;
export type NewReceiptPaymentShare = typeof receiptPaymentShares.$inferInsert;

export type ReceiptItem = typeof receiptItems.$inferSelect;
export type NewReceiptItem = typeof receiptItems.$inferInsert;

export type ItemClaim = typeof itemClaims.$inferSelect;
export type NewItemClaim = typeof itemClaims.$inferInsert;

export type ItemClaimEvent = typeof itemClaimEvents.$inferSelect;
export type NewItemClaimEvent = typeof itemClaimEvents.$inferInsert;

export type MemberInvite = typeof memberInvites.$inferSelect;
export type NewMemberInvite = typeof memberInvites.$inferInsert;

export type MemberLinkRequest = typeof memberLinkRequests.$inferSelect;
export type NewMemberLinkRequest = typeof memberLinkRequests.$inferInsert;

export type MemberLinkEvent = typeof memberLinkEvents.$inferSelect;
export type NewMemberLinkEvent = typeof memberLinkEvents.$inferInsert;

export type GuestDeviceToken = typeof guestDeviceTokens.$inferSelect;
export type NewGuestDeviceToken = typeof guestDeviceTokens.$inferInsert;

export type QuickSplit = typeof quickSplits.$inferSelect;
export type NewQuickSplit = typeof quickSplits.$inferInsert;

export type Settlement = typeof settlements.$inferSelect;
export type NewSettlement = typeof settlements.$inferInsert;
