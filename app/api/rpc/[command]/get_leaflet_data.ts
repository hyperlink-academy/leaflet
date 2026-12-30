import { PUBLIC_PUBLICATION_COLUMNS } from "src/utils/publicPublicationColumns";
import { z } from "zod";
import { makeRoute } from "../lib";
import type { Env } from "./route";
import { isUuid } from "src/utils/isUuid";

export type GetLeafletDataReturnType = Awaited<
  ReturnType<(typeof get_leaflet_data)["handler"]>
>;

const leaflets_in_publications_query = `leaflets_in_publications(*, publications!leaflets_in_publications_publication_fkey(${PUBLIC_PUBLICATION_COLUMNS}, defaults, publication_contributors(contributor_did, confirmed, created_at), publication_newsletter_settings(enabled), publication_membership_settings(enabled, subscriber_tier_name, subscriber_tier_description), publication_membership_tiers(id, name, billing, price_cents, active)), documents(*))`;
const leaflets_to_documents_query = `leaflets_to_documents(*, documents(*))`;
// Set when this token is a publication's draft leaflet (the single leaflet
// holding the publication's draft pages, nav, and theme).
const draft_publication_query = `publications!publications_draft_leaflet_fkey(${PUBLIC_PUBLICATION_COLUMNS}, defaults, publication_newsletter_settings(enabled))`;
export const get_leaflet_data = makeRoute({
  route: "get_leaflet_data",
  input: z.object({
    token_id: z.string(),
  }),

  handler: async ({ token_id }, { supabase }: Pick<Env, "supabase">) => {
    if (!isUuid(token_id)) return { result: { data: null, error: null } };
    let res = await supabase
      .from("permission_tokens")
      .select(
        `*,
        permission_token_rights(*, entity_sets(permission_tokens(id, root_entity, permission_token_rights(entity_set, read, write, create_token, change_entity_set), ${leaflets_in_publications_query}, ${leaflets_to_documents_query}, ${draft_publication_query}))),
        custom_domain_routes!custom_domain_routes_edit_permission_token_fkey(*),
        ${leaflets_in_publications_query},
        ${leaflets_to_documents_query},
        ${draft_publication_query},
        publication_scheduled_posts(publish_at, status),
        reply_drafts(subject, block, identity_did)`,
      )
      .eq("id", token_id)
      .single();

    // Sibling tokens include the edit link, and so does `leaflet` on the rows
    // joined through them. A viewer who can't write gets their own id instead.
    for (let right of res.data?.permission_token_rights ?? []) {
      if (right.write) continue;
      for (let sibling of right.entity_sets?.permission_tokens ?? []) {
        sibling.id = token_id;
        for (let row of [
          ...sibling.leaflets_in_publications,
          ...sibling.leaflets_to_documents,
        ])
          row.leaflet = token_id;
      }
    }

    type t = typeof res;
    type data = Exclude<t["data"], null>;

    //All of these shenanigans are to make entity_set optional so that we don't have to write it when we create this data elsewhere, mainly in LeafletList
    return {
      result: res as Omit<t, "data"> & {
        data:
          | null
          | (Omit<data, "permission_token_rights" | "reply_drafts"> & {
              reply_drafts?: data["reply_drafts"];
              permission_token_rights: (Omit<
                data["permission_token_rights"][0],
                "entity_sets"
              > & {
                entity_sets?: data["permission_token_rights"][0]["entity_sets"];
              })[];
            });
      },
    };
  },
});
