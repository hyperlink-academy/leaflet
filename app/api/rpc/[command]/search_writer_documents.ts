import { z } from "zod";
import { makeRoute } from "../lib";
import type { Env } from "./route";
import { getAuthIdentity } from "src/auth";
import { searchWriterDocuments } from "src/writerDocuments";

export type SearchWriterDocumentsReturnType = Awaited<
  ReturnType<(typeof search_writer_documents)["handler"]>
>;

export const search_writer_documents = makeRoute({
  route: "search_writer_documents",
  input: z.object({
    query: z.string(),
    limit: z.number().int().min(1).max(50).optional().default(20),
  }),
  handler: async ({ query, limit }, { supabase }: Pick<Env, "supabase">) => {
    const identity = await getAuthIdentity();
    if (!identity?.atp_did) return { result: { documents: [] } };
    return {
      result: {
        documents: await searchWriterDocuments(supabase, identity.atp_did, {
          query,
          limit,
        }),
      },
    };
  },
});
