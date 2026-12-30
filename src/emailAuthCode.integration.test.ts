import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { email_auth_tokens } from "drizzle/schema";
import { Pool } from "pg";
import { afterAll, describe, expect, test } from "vitest";
import {
  AUTH_CODE_MAX_ATTEMPTS,
  AUTH_CODE_THROTTLE_MS,
  AUTH_CODE_TTL_MS,
  checkAuthCode,
  checkLatestAuthCode,
  issueAuthCode,
} from "./emailAuthCode";

const TEST_DB_URL =
  process.env.TEST_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let pool = new Pool({ connectionString: TEST_DB_URL, max: 10 });
let db = drizzle(pool);

let dbAvailable = await pool
  .query(
    "select 1 from information_schema.columns where table_name = 'email_auth_tokens' and column_name = 'purpose'",
  )
  .then((r) => r.rowCount === 1)
  .catch(() => false);
if (!dbAvailable) {
  if (process.env.CI)
    throw new Error(
      `Auth code integration tests require a migrated database at ${TEST_DB_URL}`,
    );
  console.warn(
    `Skipping auth code integration tests: no migrated database at ${TEST_DB_URL}`,
  );
}

let emails: string[] = [];
afterAll(async () => {
  for (let email of emails)
    await db
      .delete(email_auth_tokens)
      .where(eq(email_auth_tokens.email, email));
  await pool.end();
});

function newEmail() {
  let email = `${randomUUID()}@example.com`;
  emails.push(email);
  return email;
}

async function issue(email = newEmail()) {
  let { id, code } = await issueAuthCode(db, email, "sign_in");
  if (!code) throw new Error("expected a fresh code");
  return { id, code, email };
}

async function age(id: string, ms: number) {
  await db
    .update(email_auth_tokens)
    .set({ created_at: new Date(Date.now() - ms).toISOString() })
    .where(eq(email_auth_tokens.id, id));
}

// Never produced by the generator, which emits hex.
const WRONG = "ZZZZZZ";

describe.skipIf(!dbAvailable)("email auth codes", () => {
  test("accepts the right code, ignoring case and whitespace", async () => {
    let { id, code, email } = await issue();
    expect(await checkAuthCode(db, id, ` ${code.toLowerCase()} `)).toEqual({
      ok: true,
      value: { email },
    });
  });

  test("accepts a code just inside the TTL and rejects it after", async () => {
    let { id, code } = await issue();
    await age(id, AUTH_CODE_TTL_MS - 10_000);
    expect((await checkAuthCode(db, id, code)).ok).toBe(true);
    await age(id, AUTH_CODE_TTL_MS + 1000);
    expect(await checkAuthCode(db, id, code)).toEqual({
      ok: false,
      error: "code_expired",
    });
  });

  test("the right code stops working once attempts run out", async () => {
    let { id, code } = await issue();
    for (let i = 1; i < AUTH_CODE_MAX_ATTEMPTS; i++)
      expect(await checkAuthCode(db, id, WRONG)).toEqual({
        ok: false,
        error: "invalid_code",
      });
    for (let guess of [WRONG, code])
      expect(await checkAuthCode(db, id, guess)).toEqual({
        ok: false,
        error: "code_expired",
      });
  });

  test("parallel guesses can't exceed the limit", async () => {
    let { id } = await issue();
    await Promise.all(
      Array.from({ length: 30 }, () => checkAuthCode(db, id, WRONG)),
    );
    let [row] = await db
      .select()
      .from(email_auth_tokens)
      .where(eq(email_auth_tokens.id, id));
    expect(row.attempts).toBe(AUTH_CODE_MAX_ATTEMPTS);
  });

  test("a confirmed token can't be confirmed again", async () => {
    let { id, code } = await issue();
    await db
      .update(email_auth_tokens)
      .set({ confirmed: true })
      .where(eq(email_auth_tokens.id, id));
    expect((await checkAuthCode(db, id, code)).ok).toBe(false);
  });

  test("parallel requests issue a single code", async () => {
    let email = newEmail();
    let issued = await Promise.all(
      Array.from({ length: 10 }, () => issueAuthCode(db, email, "sign_in")),
    );
    expect(new Set(issued.map((t) => t.id)).size).toBe(1);
    expect(issued.filter((t) => t.code)).toHaveLength(1);
  });

  test("running out of attempts doesn't bypass the send throttle", async () => {
    let { id, email } = await issue();
    for (let i = 0; i < AUTH_CODE_MAX_ATTEMPTS; i++)
      await checkAuthCode(db, id, WRONG);
    expect(await issueAuthCode(db, email, "sign_in")).toEqual({
      id,
      code: null,
    });
    await age(id, AUTH_CODE_THROTTLE_MS + 1000);
    expect((await issue(email)).id).not.toBe(id);
  });

  test("a code only works for the purpose it was sent for", async () => {
    let email = newEmail();
    let { id, code } = await issueAuthCode(db, email, "reply_to");
    expect((await checkAuthCode(db, id, code!)).ok).toBe(false);
    expect((await checkLatestAuthCode(db, email, code!, "subscribe")).ok).toBe(
      false,
    );
    expect(await checkLatestAuthCode(db, email, code!, "reply_to")).toEqual({
      ok: true,
      value: { tokenId: id },
    });
  });

  test("by-email guesses share one limit, and only the newest code counts", async () => {
    let email = newEmail();
    let first = await issueAuthCode(db, email, "subscribe");
    await age(first.id, AUTH_CODE_THROTTLE_MS + 1000);
    let second = await issueAuthCode(db, email, "subscribe");
    expect(
      await checkLatestAuthCode(db, email, first.code!, "subscribe"),
    ).toEqual({ ok: false, error: "invalid_code" });
    for (let i = 1; i < AUTH_CODE_MAX_ATTEMPTS; i++)
      await checkLatestAuthCode(db, email, WRONG, "subscribe");
    expect(
      await checkLatestAuthCode(db, email, second.code!, "subscribe"),
    ).toEqual({ ok: false, error: "code_expired" });
  });
});
