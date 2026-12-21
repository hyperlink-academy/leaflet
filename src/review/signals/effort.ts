import type { Signal } from "../types";

// Care spent on how the writing looks. Evidence of a person, not proof: an
// operator can set a theme too, so these temper a verdict and never clear one.

export const effortCustomTheme: Signal = {
  id: "effort.custom_theme",
  version: 1,
  cost: "cheap",
  async compute(account) {
    let customized = account.publications
      .filter((p) => p.customTheme.length > 0)
      .map((p) => ({ name: p.name, changed: p.customTheme }));
    return {
      value: customized.length > 0,
      evidence: {
        publications: account.publications.length,
        customized,
      },
    };
  },
};

export const effortCustomDomain: Signal = {
  id: "effort.custom_domain",
  version: 1,
  cost: "cheap",
  async compute(account) {
    return {
      value: account.customDomains.length > 0,
      evidence: { domains: account.customDomains },
    };
  },
};

export const effortCoverImages: Signal = {
  id: "effort.cover_images",
  version: 1,
  cost: "cheap",
  async compute(account) {
    let docs = account.documents;
    let withCover = docs.filter((d) => d.coverImage).length;
    return {
      value: docs.length ? Number((withCover / docs.length).toFixed(3)) : 0,
      evidence: { documents: docs.length, withCover },
    };
  },
};
