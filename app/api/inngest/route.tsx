import { serve } from "inngest/next";
import { inngest } from "app/api/inngest/client";
import { index_post_mention } from "./functions/index_post_mention";
import { come_online } from "./functions/come_online";
import { index_follows } from "./functions/index_follows";
import { migrate_user_to_standard } from "./functions/migrate_user_to_standard";
import { fix_standard_document_publications } from "./functions/fix_standard_document_publications";
import { fix_incorrect_site_values } from "./functions/fix_incorrect_site_values";
import { fix_standard_document_postref } from "./functions/fix_standard_document_postref";
import {
  cleanup_expired_oauth_sessions,
  check_oauth_session,
} from "./functions/cleanup_expired_oauth_sessions";
import { write_records_to_pds } from "./functions/write_records_to_pds";
import { delete_records_from_pds } from "./functions/delete_records_from_pds";
import { sync_document_metadata } from "./functions/sync_document_metadata";
import { send_post_broadcast } from "./functions/send_post_broadcast";
import {
  wider_release_post,
  write_wider_release_pds_copy,
} from "./functions/wider_release_post";
import {
  send_email_post,
  send_email_post_on_subscribe,
} from "./functions/send_email_post";
import { publish_scheduled_post } from "./functions/publish_scheduled_post";
import { cleanup_deleted_blobs } from "./functions/cleanup_deleted_blobs";
import {
  repair_publication_links,
  repair_publication_links_batch,
} from "./functions/repair_publication_links";
import { review_account } from "./functions/review_account";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    index_post_mention,
    come_online,
    index_follows,
    migrate_user_to_standard,
    fix_standard_document_publications,
    fix_incorrect_site_values,
    fix_standard_document_postref,
    cleanup_expired_oauth_sessions,
    check_oauth_session,
    write_records_to_pds,
    delete_records_from_pds,
    sync_document_metadata,
    send_post_broadcast,
    wider_release_post,
    write_wider_release_pds_copy,
    send_email_post,
    send_email_post_on_subscribe,
    publish_scheduled_post,
    cleanup_deleted_blobs,
    review_account,
    repair_publication_links,
    repair_publication_links_batch,
  ],
});
