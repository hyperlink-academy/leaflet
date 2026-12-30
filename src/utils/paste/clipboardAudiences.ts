import { isMembershipAudience, questionsAudience } from "src/questionsAudience";
import type { ClipboardFact } from "./clipboardBlocks";
import type { ClipboardDestination } from "./htmlToBlocks";

export const audienceBlockTypes = [
  "reply",
  "questions",
  "members-only-delimiter",
] as const;
type AudienceBlock = (typeof audienceBlockTypes)[number];
export function isAudienceBlock(type: string): type is AudienceBlock {
  return audienceBlockTypes.includes(type as AudienceBlock);
}

export function normalizeClipboardAudiences(
  type: AudienceBlock,
  values: ClipboardFact[],
  publication: string | undefined,
  destination?: ClipboardDestination,
): ClipboardFact[] {
  const samePublication =
    !!destination?.publication && publication === destination.publication;
  const activeTierIds =
    destination?.tierIds ?? destination?.membersOnly?.tierIds ?? [];
  const keepTier = (id: string) =>
    samePublication && activeTierIds.includes(id);
  if (type === "reply" || type === "questions") {
    const audienceAttribute = `${type}/audience` as const;
    const tierAttribute = `${type}/audience-tier` as const;
    const audienceValue = values.find(
      (f) => f.attribute === audienceAttribute,
    )?.data;
    let audience = questionsAudience(
      audienceValue?.type === "string" ? audienceValue.value : undefined,
    );
    const tiers = values.filter(
      (f) =>
        f.attribute === tierAttribute &&
        f.data.type === "string" &&
        keepTier(f.data.value),
    );
    if (isMembershipAudience(audience) && !destination?.publication)
      audience = "anyone";
    if (audience === "tiers" && tiers.length === 0)
      audience = activeTierIds.length ? "paid" : "subscribers";
    if (audience === "paid" && activeTierIds.length === 0)
      audience = "subscribers";
    values = values.filter(
      (f) => f.attribute !== audienceAttribute && f.attribute !== tierAttribute,
    );
    if (audienceValue)
      values.push({
        attribute: audienceAttribute,
        data: { type: "string", value: audience },
      });
    if (audience === "tiers") values.push(...tiers);
  }
  if (type === "members-only-delimiter") {
    const defaultAudience =
      destination?.membersOnly?.defaultAudience ??
      (activeTierIds.length ? "paid" : "subscribers");
    const audience = values.find(
      (f) => f.attribute === "block/members-only-audience",
    )?.data;
    const tiers = values.filter(
      (f) =>
        f.attribute === "block/members-only-tier" &&
        f.data.type === "string" &&
        keepTier(f.data.value),
    );
    values = values
      .filter(
        (f) =>
          f.attribute !== "block/members-only-audience" &&
          f.attribute !== "block/members-only-tier",
      )
      .map((f) => {
        if (
          f.data.type !== "audience-union" ||
          f.data.value.audience !== "tiers"
        )
          return f;
        const tierIds = f.data.value.tierIds.filter(keepTier);
        return {
          attribute: f.attribute,
          data: {
            type: "audience-union",
            value: tierIds.length
              ? { audience: "tiers", tierIds }
              : { audience: defaultAudience },
          },
        };
      });
    if (
      !samePublication ||
      audience?.type !== "string" ||
      !["paid", "subscribers", "tiers"].includes(audience.value) ||
      (audience.value === "tiers" && tiers.length === 0)
    ) {
      values.unshift({
        attribute: "block/members-only-audience",
        data: { type: "string", value: defaultAudience },
      });
    } else {
      values.unshift(
        { attribute: "block/members-only-audience", data: audience },
        ...tiers,
      );
    }
  }
  return values;
}
