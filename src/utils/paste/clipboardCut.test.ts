import { expect, test, vi } from "vitest";
import type { Block } from "components/Blocks/Block";
import type { ReadTransaction } from "replicache";
import { cutBlockSelection } from "src/utils/checkBlockCut";
import { useUIState } from "src/useUIState";
import { mutations, type MutationContext } from "src/replicache/mutations";

const block = (
  type: Block["type"],
  entityID: string,
  parent = "canvas",
): Block => ({ type, entityID, parent, factID: entityID, position: "" });

function fixture(index: Record<string, unknown[]> = {}) {
  const tx = {
    scan: ({ prefix }: { prefix: string }) => ({
      toArray: async () => index[prefix] ?? [],
    }),
  } as unknown as ReadTransaction;
  const removeBlock = vi.fn(async () => {});
  const rep = {
    query: async <T>(read: (tx: ReadTransaction) => Promise<T>) => read(tx),
    mutate: { removeBlock },
  } as unknown as Parameters<typeof cutBlockSelection>[0];
  return { rep, removeBlock };
}

test("cuts the exact canvas selection after the clipboard write and allows a paywall", async () => {
  const { rep, removeBlock } = fixture();
  const write = vi.fn(async () => expect(removeBlock).not.toHaveBeenCalled());
  const selection = [
    block("drawing", "ink"),
    block("members-only-delimiter", "gate", "post"),
  ];
  expect(await cutBlockSelection(rep, selection, write)).toBe(true);
  expect(removeBlock).toHaveBeenCalledExactlyOnceWith([
    { blockEntity: "ink", parent: "canvas" },
    { blockEntity: "gate", parent: "post" },
  ]);
});

test("a failed clipboard write or protected canvas descendant leaves the selection in place", async () => {
  const { rep, removeBlock } = fixture({
    "group-card/block": [{ attribute: "card/block", data: { value: "poll" } }],
    "poll-block/type": [{ attribute: "block/type", data: { value: "poll" } }],
  });
  const write = vi.fn(async () => {
    throw new Error("clipboard denied");
  });
  expect(await cutBlockSelection(rep, [block("group", "group")], write)).toBe(
    false,
  );
  expect(write).not.toHaveBeenCalled();
  await expect(
    cutBlockSelection(rep, [block("drawing", "ink")], write),
  ).rejects.toThrow("clipboard denied");
  expect(removeBlock).not.toHaveBeenCalled();
});

test("cut closes the linked pages of every removed card", async () => {
  const original = useUIState.getState().openPages;
  useUIState.setState({ openPages: ["root", "page-a", "page-b", "other"] });
  try {
    const { rep } = fixture({
      "card-a-block/type": [
        { attribute: "block/type", data: { value: "card" } },
      ],
      "card-b-block/type": [
        { attribute: "block/type", data: { value: "embedded-canvas" } },
      ],
      "card-a-block/card": [
        { attribute: "block/card", data: { value: "page-a" } },
      ],
      "card-b-block/card": [
        { attribute: "block/card", data: { value: "page-b" } },
      ],
    });
    expect(
      await cutBlockSelection(
        rep,
        [block("card", "card-a"), block("embedded-canvas", "card-b")],
        async () => {},
      ),
    ).toBe(true);
    expect(useUIState.getState().openPages).toEqual(["root", "other"]);
  } finally {
    useUIState.setState({ openPages: original });
  }
});

test("the shared block removal mutation deletes its owned footnotes", async () => {
  const deleteEntity = vi.fn(async (_id: string) => {});
  const retractFact = vi.fn(async (_id: string) => {});
  const ctx = {
    scanIndex: {
      eav: async (entity: string, attribute: string) =>
        entity === "text" && attribute === "block/footnote"
          ? [{ id: "note-ref", data: { value: "note" } }]
          : [],
    },
    deleteEntity,
    retractFact,
    runOnClient: async () => {},
    runOnServer: async () => {},
  } as unknown as MutationContext;
  await mutations.removeBlock([{ blockEntity: "text" }], ctx);
  expect(retractFact).toHaveBeenCalledExactlyOnceWith("note-ref");
  expect(deleteEntity.mock.calls).toEqual([["note"], ["text"]]);
});
