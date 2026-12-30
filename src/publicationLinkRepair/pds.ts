import { AtpAgent } from "@atproto/api";
import { REPAIRABLE_COLLECTIONS, type RepoRecord } from "./plan";

// Every record in a repo that can link to a publication. Reads are public, so
// this needs no session.
export async function readRepairableRecords(
  did: string,
  pds: string,
): Promise<RepoRecord[]> {
  const agent = new AtpAgent({ service: pds });
  const perCollection = await Promise.all(
    REPAIRABLE_COLLECTIONS.map(async (collection) => {
      const records: RepoRecord[] = [];
      let cursor: string | undefined;
      do {
        const { data } = await agent.com.atproto.repo.listRecords({
          repo: did,
          collection,
          limit: 100,
          cursor,
        });
        records.push(...data.records);
        cursor = data.records.length > 0 ? data.cursor : undefined;
      } while (cursor);
      return records;
    }),
  );
  return perCollection.flat();
}
