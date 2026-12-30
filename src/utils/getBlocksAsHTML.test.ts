// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import type { ReadTransaction } from "replicache";
import { getBlocksAsHTML } from "./getBlocksAsHTML";

async function copyLink(title?: string) {
  const facts = [
    { attribute: "link/url", value: "https://example.com/a" },
    ...(title === undefined ? [] : [{ attribute: "link/title", value: title }]),
  ].map(({ attribute, value }) => ({
    id: attribute,
    entity: "link",
    attribute,
    data: { type: "string", value },
  }));
  const tx = {
    scan: ({ prefix }: { prefix: string }) => ({
      toArray: async () =>
        facts.filter((f) => `${f.entity}-${f.attribute}`.startsWith(prefix)),
    }),
  } as unknown as ReadTransaction;
  const rep = {
    query: <T>(fn: (tx: ReadTransaction) => T) => Promise.resolve(fn(tx)),
  } as Parameters<typeof getBlocksAsHTML>[0];
  const [html] = await getBlocksAsHTML(rep, [
    {
      type: "link",
      entityID: "link",
      parent: "p",
      position: "a0",
      factID: "f",
    },
  ]);
  return html;
}

describe("copying a link card", () => {
  test("uses the title", async () => {
    expect(await copyLink("My title")).toContain(">My title</a>");
  });
  test.each([undefined, "", "  "])(
    "falls back to the URL for %j",
    async (t) => {
      expect(await copyLink(t)).toContain(">https://example.com/a</a>");
    },
  );
});
