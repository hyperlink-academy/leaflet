"use client";
import { removeDomainAssignment } from "actions/domains";
import {
  useIdentityData,
  mutateIdentityData,
} from "components/IdentityProvider";
import type { CustomDomain } from "./DomainTab";
import { AssignedDomainMenu } from "./AssignedDomainMenu";
import { preconnect } from "react-dom";
import { useDomainStatus } from "./useDomainStatus";

export function PublicationDomain(props: { domain: CustomDomain }) {
  let { mutate: mutateIdentity } = useIdentityData();
  let domain = props.domain.domain;
  let { pending } = useDomainStatus(domain);
  let url = `https://${domain}`;
  let pubName =
    props.domain.publication_domains[0]?.publications?.name ??
    "Unnamed Publication";
  return (
    <div className="flex flex-row gap-2 w-full opaque-container px-2 py-1">
      <a
        href={url}
        target="_blank"
        onMouseEnter={() => preconnect(url)}
        onPointerDown={() => preconnect(url)}
        className="group hover:text-accent-contrast! hover:no-underline grow flex items-start gap-2 min-1-0 text-secondary"
      >
        <div
          className={`truncate ${pending ? "animate-pulse" : "font-bold"}`}
        >
          {domain}
        </div>
        <div className="truncate italic text-tertiary group-hover:text-accent-contrast min-w-0">
          - {pubName}
        </div>
      </a>
      <AssignedDomainMenu
        domain={domain}
        unlinkLabel="Unlink from publication"
        linkedItem={pubName}
        onUnassign={async () => {
          mutateIdentityData(mutateIdentity, (draft) => {
            let domainData = draft.custom_domains.find(
              (d) => d.domain === domain,
            );
            if (domainData) domainData.publication_domains = [];
          });
          await removeDomainAssignment({ domain });
        }}
      />
    </div>
  );
}
