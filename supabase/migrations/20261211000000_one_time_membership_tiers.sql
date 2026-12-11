-- One-time membership tiers. A tier has one base price whose unit `billing`
-- names: per month for recurring tiers (which may also offer an annual price),
-- or a single lifetime payment. A one-time purchase is an ordinary membership
-- row with no subscription and no period end, so it never lapses.

alter table public.publication_membership_tiers
  rename column monthly_price_cents to price_cents;
alter table public.publication_membership_tiers
  rename column stripe_price_monthly_id to stripe_price_id;

alter table public.publication_membership_tiers
  rename constraint publication_membership_tiers_monthly_price_check
    to publication_membership_tiers_price_check;
alter table public.publication_membership_tiers
  rename constraint publication_membership_tiers_active_monthly_price_check
    to publication_membership_tiers_active_price_check;

alter table public.publication_membership_tiers
  add column billing text not null default 'recurring',
  add constraint publication_membership_tiers_billing_check
    CHECK (billing IN ('recurring', 'one_time')),
  add constraint publication_membership_tiers_one_time_annual_check
    CHECK (billing = 'recurring' OR (annual_price_cents IS NULL AND stripe_price_annual_id IS NULL));

-- The one-off invoice that paid for a one-time membership; webhooks find the
-- row by it, the way subscription events find rows by stripe_subscription_id.
alter table public.publication_memberships
  add column stripe_invoice_id text;

CREATE UNIQUE INDEX publication_memberships_stripe_invoice_id_key
  ON public.publication_memberships USING btree (stripe_invoice_id);
