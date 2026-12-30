-- Subscription and newsletter reply-to codes share this table with sign-in
-- codes; a code is only accepted for the purpose it was sent for.
alter table "public"."email_auth_tokens"
  add column "purpose" text not null default 'sign_in';
