"use client";
import { Fragment } from "react";
import { removeDomainAssignment, removeDomainRoute } from "actions/domains";
import {
  useIdentityData,
  mutateIdentityData,
} from "components/IdentityProvider";
import type { CustomDomain } from "./DomainTab";
import { UnassignButton } from "./UnassignButton";
import { AssignedDomainMenu } from "./AssignedDomainMenu";
import { getLeafletTitle } from "src/utils/getLeafletTitle";
import { SpeedyLink } from "components/SpeedyLink";
import { useDomainStatus } from "./useDomainStatus";

export function LeafletDomain(props: { domain: CustomDomain }) {
  let { mutate: mutateIdentity } = useIdentityData();
  let domain = props.domain.domain;
  let { pending } = useDomainStatus(domain);
  let routes = props.domain.custom_domain_routes;
  let titleOf = (route: (typeof routes)[number]) =>
    route.leaflet ? getLeafletTitle(route.leaflet) : "Untitled";

  return (
    <>
      <div className="flex flex-col w-full opaque-container px-2 py-1">
        <div className="flex gap-2 items-center  ">
          <div
            className={`grow truncate min-w-0 ${pending ? "animate-pulse" : "font-bold"}`}
          >
            {domain}
          </div>
          <AssignedDomainMenu
            domain={domain}
            unlinkLabel={
              routes.length > 1
                ? "Unlink from all leaflets"
                : "Unlink from leaflet"
            }
            linkedItem={
              routes.length > 1
                ? `${routes.length} leaflets`
                : titleOf(routes[0])
            }
            onUnassign={async () => {
              mutateIdentityData(mutateIdentity, (draft) => {
                let domainData = draft.custom_domains.find(
                  (d) => d.domain === domain,
                );
                if (domainData) domainData.custom_domain_routes = [];
              });
              await removeDomainAssignment({ domain });
            }}
          />
        </div>

        <div className="flex flex-col gap-0.5">
          <hr className="my-1 -mx-2" />

          {routes.map((route) => {
            let leafletTitle = titleOf(route);

            return (
              <Fragment key={route.id}>
                <div className="flex gap-2 items-center justify-between">
                  <SpeedyLink
                    href={`/${route.edit_permission_token}`}
                    className="truncate min-w-0 text-tertiary no-underline! flex gap-2 hover:text-accent-contrast"
                  >
                    <div className=" truncate min-w-0 ">{route.route}</div>

                    <div className="grow truncate min-w-0 italic">
                      - {leafletTitle}
                    </div>
                  </SpeedyLink>
                  {routes.length > 1 && (
                    <UnassignButton
                      domain={domain + route.route}
                      linkedItem={leafletTitle}
                      onUnassign={async () => {
                        mutateIdentityData(mutateIdentity, (draft) => {
                          let domainData = draft.custom_domains.find(
                            (d) => d.domain === domain,
                          );
                          if (domainData)
                            domainData.custom_domain_routes =
                              domainData.custom_domain_routes.filter(
                                (r) => r.id !== route.id,
                              );
                        });
                        await removeDomainRoute({ routeId: route.id });
                      }}
                    />
                  )}
                </div>
                <hr className="last:hidden border-dashed" />
              </Fragment>
            );
          })}
        </div>
      </div>
    </>
  );
}
