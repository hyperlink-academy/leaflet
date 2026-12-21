import { sql } from "drizzle-orm";

// drizzle's sql template spreads a JS array into a parameter list, so arrays
// go over as one newline-joined text param.
export const textArray = (values: string[]) =>
  sql`string_to_array(${values.join("\n")}, E'\n')`;

// LIKE pattern for every record uri in the account's repo, with the DID's own
// characters escaped so they can't act as wildcards.
export const repoUriPattern = (did: string) =>
  `at://${did.replace(/[\\%_]/g, "\\$&")}/%`;
