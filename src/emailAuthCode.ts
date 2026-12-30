import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { email_auth_tokens } from "drizzle/schema";
import type { AuthCodeError } from "src/authCodeErrors";
import { Err, Ok, type Result } from "src/result";
import {
  generateConfirmationCode,
  matchesConfirmationCode,
} from "src/utils/confirmationEmail";

export const AUTH_CODE_TTL_MS = 15 * 60 * 1000;
export const AUTH_CODE_MAX_ATTEMPTS = 5;

// Throttle window for sending auth codes to a given email. Exposed via an
// unauthenticated GET endpoint (see app/api/auth/email-login), so without this a
// crafted link could spam a victim's inbox. Within the window we hand back the
// existing unconfirmed token instead of minting a new one and sending again —
// the code from the first email still works. A token that is out of attempts is
// handed back too: every new code carries fresh guesses, so this window is also
// what bounds guessing across codes.
export const AUTH_CODE_THROTTLE_MS = 60 * 1000;

// Codes for different purposes are throttled separately and aren't
// interchangeable. Only "sign_in" tokens are ever confirmed into sessions.
export type AuthCodePurpose = "sign_in" | "subscribe" | "reply_to";

const since = (ms: number) => new Date(Date.now() - ms).toISOString();

// `code` is null when an existing token was handed back and nothing needs sending.
export async function issueAuthCode(
  db: NodePgDatabase,
  email: string,
  purpose: AuthCodePurpose,
): Promise<{ id: string; code: string | null }> {
  return db.transaction(async (tx) => {
    // Concurrent requests would otherwise all miss the throttle check.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`email_auth_code:${purpose}:${email}`}, 0))`,
    );
    const [recent] = await tx
      .select({ id: email_auth_tokens.id })
      .from(email_auth_tokens)
      .where(
        and(
          eq(email_auth_tokens.email, email),
          eq(email_auth_tokens.purpose, purpose),
          eq(email_auth_tokens.confirmed, false),
          gt(email_auth_tokens.created_at, since(AUTH_CODE_THROTTLE_MS)),
        ),
      )
      .orderBy(desc(email_auth_tokens.created_at))
      .limit(1);
    if (recent) return { id: recent.id, code: null };

    const code = generateConfirmationCode();
    const [token] = await tx
      .insert(email_auth_tokens)
      .values({ email, purpose, confirmation_code: code, confirmed: false })
      .returning({ id: email_auth_tokens.id });
    return { id: token.id, code };
  });
}

// Spends one attempt on an unconfirmed token and checks the code. The limit is
// enforced by the UPDATE itself so parallel guesses can't outrun it. Confirmed
// tokens are live sessions and never match.
export async function checkAuthCode(
  db: NodePgDatabase,
  tokenId: string,
  code: string,
  purpose: AuthCodePurpose = "sign_in",
): Promise<Result<{ email: string }, AuthCodeError>> {
  const [token] = await db
    .update(email_auth_tokens)
    .set({ attempts: sql`${email_auth_tokens.attempts} + 1` })
    .where(
      and(
        eq(email_auth_tokens.id, tokenId),
        eq(email_auth_tokens.purpose, purpose),
        eq(email_auth_tokens.confirmed, false),
        lt(email_auth_tokens.attempts, AUTH_CODE_MAX_ATTEMPTS),
        gt(email_auth_tokens.created_at, since(AUTH_CODE_TTL_MS)),
      ),
    )
    .returning({
      email: email_auth_tokens.email,
      confirmation_code: email_auth_tokens.confirmation_code,
      attempts: email_auth_tokens.attempts,
    });
  if (!token?.email) return Err("code_expired");
  if (!matchesConfirmationCode(token.confirmation_code, code))
    return Err(
      token.attempts >= AUTH_CODE_MAX_ATTEMPTS
        ? "code_expired"
        : "invalid_code",
    );
  return Ok({ email: token.email });
}

// For flows that know the address but not the token. Only the newest code
// counts, so the limit holds per address however many publications ask for one.
export async function checkLatestAuthCode(
  db: NodePgDatabase,
  email: string,
  code: string,
  purpose: AuthCodePurpose,
): Promise<Result<{ tokenId: string }, AuthCodeError>> {
  const [latest] = await db
    .select({ id: email_auth_tokens.id })
    .from(email_auth_tokens)
    .where(
      and(
        eq(email_auth_tokens.email, email),
        eq(email_auth_tokens.purpose, purpose),
        eq(email_auth_tokens.confirmed, false),
      ),
    )
    .orderBy(desc(email_auth_tokens.created_at))
    .limit(1);
  if (!latest) return Err("code_expired");
  const checked = await checkAuthCode(db, latest.id, code, purpose);
  return checked.ok ? Ok({ tokenId: latest.id }) : checked;
}

export async function deleteAuthCode(db: NodePgDatabase, tokenId: string) {
  await db.delete(email_auth_tokens).where(eq(email_auth_tokens.id, tokenId));
}
