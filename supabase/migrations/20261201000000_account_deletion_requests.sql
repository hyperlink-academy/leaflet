-- An admin's request that an account delete its own Leaflet records from its
-- PDS, used when the admin can't act as them (their OAuth session expired).
-- The account opens /delete-records, logs in, and runs the deletion there.
create table "public"."account_deletion_requests" (
  "identity_id" uuid primary key references "public"."identities" ("id") on delete cascade,
  "created_at" timestamp with time zone not null default now(),
  "expires_at" timestamp with time zone not null,
  "completed_at" timestamp with time zone,
  "result" jsonb
);

alter table "public"."account_deletion_requests" enable row level security;
