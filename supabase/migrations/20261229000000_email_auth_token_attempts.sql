-- Guesses made against a sign-in code. src/emailAuthCode.ts stops accepting a
-- code once this reaches its limit.
alter table "public"."email_auth_tokens"
  add column "attempts" integer not null default 0;
