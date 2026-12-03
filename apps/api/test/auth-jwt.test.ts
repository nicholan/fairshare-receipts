import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import {
	createSupabaseTokenVerifier,
	SupabaseTokenError,
	supabaseIssuerFromUrl,
	supabaseJwksUrlFromEnv,
} from "../src/auth/jwt";
import {
	signSupabaseToken,
	TEST_AUDIENCE,
	TEST_ISSUER,
	testVerifier,
} from "./auth-helpers";

async function expectRejected(token: string): Promise<void> {
	await expect(testVerifier(token)).rejects.toBeInstanceOf(SupabaseTokenError);
}

describe("Supabase access token verification", () => {
	it("maps a valid anonymous token to guest claims", async () => {
		const subject = crypto.randomUUID();
		const sessionId = crypto.randomUUID();

		const claims = await testVerifier(
			await signSupabaseToken({ sub: subject, sessionId }),
		);

		expect(claims).toEqual({
			subject,
			sessionId,
			isAnonymous: true,
			email: null,
			emailVerified: false,
		});
	});

	it("maps a linked account token with an email", async () => {
		const claims = await testVerifier(
			await signSupabaseToken({
				isAnonymous: false,
				email: "person@example.com",
				emailVerified: true,
			}),
		);

		expect(claims).toMatchObject({
			isAnonymous: false,
			email: "person@example.com",
			emailVerified: true,
		});
	});

	it("normalizes a blank email claim to null", async () => {
		const claims = await testVerifier(
			await signSupabaseToken({ email: "   " }),
		);
		expect(claims.email).toBeNull();
	});

	it("rejects a token from another issuer", async () => {
		await expectRejected(
			await signSupabaseToken({ issuer: "https://other.example/auth/v1" }),
		);
	});

	it("rejects a token with the wrong audience", async () => {
		await expectRejected(
			await signSupabaseToken({ audience: "some-other-audience" }),
		);
	});

	it("rejects an expired token", async () => {
		await expectRejected(await signSupabaseToken({ expiresInSeconds: -120 }));
	});

	it("rejects a token signed by a different key", async () => {
		const { privateKey } = await generateKeyPair("ES256", {
			extractable: true,
		});
		const token = await new SignJWT({
			sub: crypto.randomUUID(),
			session_id: crypto.randomUUID(),
			is_anonymous: true,
			role: "authenticated",
		})
			.setProtectedHeader({ alg: "ES256", kid: "test-signing-key" })
			.setIssuer(TEST_ISSUER)
			.setAudience(TEST_AUDIENCE)
			.setIssuedAt()
			.setExpirationTime("1h")
			.sign(privateKey);

		await expectRejected(token);
	});

	it("rejects a non-ES256 token even when correctly signed", async () => {
		const secret = new TextEncoder().encode("a-test-hmac-secret-value");
		const token = await new SignJWT({
			sub: crypto.randomUUID(),
			session_id: crypto.randomUUID(),
			role: "authenticated",
		})
			.setProtectedHeader({ alg: "HS256", kid: "test-signing-key" })
			.setIssuer(TEST_ISSUER)
			.setAudience(TEST_AUDIENCE)
			.setIssuedAt()
			.setExpirationTime("1h")
			.sign(secret);

		await expectRejected(token);
	});

	it("rejects a token without a subject or session id", async () => {
		await expectRejected(await signSupabaseToken({ omitSubject: true }));
		await expectRejected(await signSupabaseToken({ omitSessionId: true }));
	});

	it("rejects a service role token", async () => {
		await expectRejected(await signSupabaseToken({ role: "service_role" }));
	});

	it("rejects a token with no role claim", async () => {
		await expectRejected(await signSupabaseToken({ omitRole: true }));
	});

	it("treats a missing is_anonymous claim as a guest", async () => {
		const claims = await testVerifier(
			await signSupabaseToken({ omitIsAnonymous: true }),
		);
		expect(claims.isAnonymous).toBe(true);
	});

	it("rejects malformed tokens", async () => {
		await expectRejected("not-a-jwt");
		await expectRejected("a.b.c");
	});

	it("rejects a missing signing key resolver", async () => {
		const verifier = createSupabaseTokenVerifier({
			issuer: TEST_ISSUER,
			getKey: () => {
				throw new Error("no key");
			},
		});
		await expect(verifier(await signSupabaseToken())).rejects.toBeInstanceOf(
			SupabaseTokenError,
		);
	});
});

describe("Supabase configuration helpers", () => {
	it("derives the issuer from the project URL", () => {
		expect(supabaseIssuerFromUrl("https://abc.supabase.co/")).toBe(
			"https://abc.supabase.co/auth/v1",
		);
		expect(supabaseIssuerFromUrl("http://localhost:54321")).toBe(
			"http://localhost:54321/auth/v1",
		);
	});

	it("rejects a non-http Supabase URL", () => {
		expect(() => supabaseIssuerFromUrl("ftp://abc.supabase.co")).toThrow();
		expect(() => supabaseIssuerFromUrl("not a url")).toThrow();
	});

	it("prefers an explicit JWKS URL over the derived one", () => {
		expect(
			supabaseJwksUrlFromEnv({
				SUPABASE_URL: "https://abc.supabase.co",
				SUPABASE_JWKS_URL: "https://keys.example/jwks.json",
			}),
		).toBe("https://keys.example/jwks.json");
	});

	it("derives the JWKS URL when it is not set", () => {
		expect(
			supabaseJwksUrlFromEnv({ SUPABASE_URL: "https://abc.supabase.co/" }),
		).toBe("https://abc.supabase.co/auth/v1/.well-known/jwks.json");
	});

	it("fails when neither URL is configured", () => {
		expect(() => supabaseJwksUrlFromEnv({})).toThrow();
	});
});
