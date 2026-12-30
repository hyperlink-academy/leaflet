"use client";
import { Agent } from "@atproto/api";
import {
  useState,
  useEffect,
  useMemo,
  Fragment,
  useRef,
  useCallback,
} from "react";
import useSWR from "swr";
import * as Popover from "@radix-ui/react-popover";
import { EditorView } from "prosemirror-view";
import { callRPC } from "app/api/rpc/client";
import type * as SearchService from "lexicons/api/types/parts/page/mention/search";
import { atUriToUrl } from "src/utils/mentionUtils";
import { ArrowRightTiny } from "components/Icons/ArrowRightTiny";
import { GoBackSmall } from "components/Icons/GoBackSmall";
import { SearchTiny } from "components/Icons/SearchTiny";
import { CloseTiny } from "./Icons/CloseTiny";
import { GoToArrow } from "./Icons/GoToArrow";
import { GoBackTiny } from "./Icons/GoBackTiny";

export function MentionAutocomplete(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: React.RefObject<EditorView | null>;
  onSelect: (mention: Mention) => void;
  onEmbed?: (mention: Mention & { type: "service_result" }) => void;
  coords: { top: number; left: number } | null;
  placeholder?: string;
  // Searches only the viewer's published posts. Fixed for the menu's lifetime.
  writerPosts?: boolean;
  // Called with the typed text when a writerPosts menu closes without a
  // selection.
  onDismiss?: (query: string) => void;
  // Text typed into the editor before the input took focus.
  initialQuery?: () => string;
}) {
  const initialScope = props.writerPosts ? WRITER_POSTS_SCOPE : DEFAULT_SCOPE;
  const [searchQuery, setSearchQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const tookInitialQuery = useRef(false);

  const {
    suggestionIndex,
    setSuggestionIndex,
    suggestions,
    scope,
    setScope,
    searchComplete,
    searchFailed,
    hasDidScopableServices,
  } = useMentionSuggestions(searchQuery, props.open, initialScope);

  const noResults =
    searchComplete && searchQuery !== "" && suggestions.length === 0;

  const sortedSuggestions = useMemo(() => {
    const order: Mention["type"][] = [
      "did",
      "publication",
      "post",
      "service",
      "service_result",
    ];
    return [...suggestions].sort(
      (a, b) => order.indexOf(a.type) - order.indexOf(b.type),
    );
  }, [suggestions]);

  // Clear search when scope changes
  const handleScopeChange = useCallback(
    (newScope: MentionScope) => {
      setSearchQuery("");
      setSuggestionIndex(0);
      setScope(newScope);
    },
    [setScope, setSuggestionIndex],
  );

  // Focus input when opened
  useEffect(() => {
    if (props.open && inputRef.current) {
      // Small delay to ensure the popover is mounted
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [props.open]);

  // Reset state when closed
  useEffect(() => {
    if (!props.open) {
      tookInitialQuery.current = false;
      setSearchQuery("");
      setScope(initialScope);
      setSuggestionIndex(0);
    }
  }, [props.open, setScope, setSuggestionIndex, initialScope]);

  const dismiss = (query: string) => {
    props.onDismiss?.(query);
    props.onOpenChange(false);
  };

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    // These keys belong to the IME until the composition is committed.
    if (e.nativeEvent.isComposing) return;

    if (e.key === "Escape") {
      e.preventDefault();
      dismiss(searchQuery);
      props.view.current?.focus();
      return;
    }

    if (e.key === "Backspace" && searchQuery === "") {
      // Backspace at the start of input closes autocomplete and refocuses editor
      e.preventDefault();
      dismiss("");
      props.view.current?.focus();
      return;
    }

    // Reverse arrow key direction when popover is rendered above
    const isReversed = contentRef.current?.dataset.side === "top";
    const upKey = isReversed ? "ArrowDown" : "ArrowUp";
    const downKey = isReversed ? "ArrowUp" : "ArrowDown";

    if (e.key === upKey) {
      e.preventDefault();
      if (suggestionIndex > 0) {
        setSuggestionIndex((i) => i - 1);
      }
    } else if (e.key === downKey) {
      e.preventDefault();
      if (suggestionIndex < sortedSuggestions.length - 1) {
        setSuggestionIndex((i) => i + 1);
      }
    } else if (e.key === "Tab") {
      const selectedSuggestion = sortedSuggestions[suggestionIndex];
      if (selectedSuggestion?.type === "publication") {
        e.preventDefault();
        handleScopeChange({
          type: "publication",
          uri: selectedSuggestion.uri,
          name: selectedSuggestion.name,
        });
      } else if (selectedSuggestion?.type === "did" && hasDidScopableServices) {
        // Tab on a DID result → show services that can be scoped to this DID
        e.preventDefault();
        handleScopeChange({
          type: "did_services",
          did: selectedSuggestion.did,
          name: selectedSuggestion.displayName || selectedSuggestion.handle,
        });
      } else if (
        selectedSuggestion?.type === "service" &&
        scope.type === "did_services"
      ) {
        // Tab on a service in the DID services scope → search that service scoped to the DID
        e.preventDefault();
        handleScopeChange({
          type: "service",
          serviceUri: selectedSuggestion.serviceUri,
          name: selectedSuggestion.name,
          scope: scope.did,
          serviceName: selectedSuggestion.name,
          scopedDid: scope.did,
          scopedDidName: scope.name,
        });
      } else if (selectedSuggestion?.type === "service") {
        e.preventDefault();
        handleScopeChange(serviceScopeFromMention(selectedSuggestion));
      } else if (
        selectedSuggestion?.type === "service_result" &&
        selectedSuggestion.subscope &&
        scope.type === "service"
      ) {
        e.preventDefault();
        handleScopeChange({
          type: "service",
          serviceUri: scope.serviceUri,
          name: selectedSuggestion.name,
          scope: selectedSuggestion.subscope.scope,
          serviceName: scope.serviceName ?? scope.name,
          scopedDid: scope.scopedDid,
          scopedDidName: scope.scopedDidName,
        });
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const selectedSuggestion = sortedSuggestions[suggestionIndex];
      if (
        selectedSuggestion?.type === "service" &&
        scope.type === "did_services"
      ) {
        handleScopeChange({
          type: "service",
          serviceUri: selectedSuggestion.serviceUri,
          name: selectedSuggestion.name,
          scope: scope.did,
          serviceName: selectedSuggestion.name,
          scopedDid: scope.did,
          scopedDidName: scope.name,
        });
      } else if (selectedSuggestion?.type === "service") {
        handleScopeChange(serviceScopeFromMention(selectedSuggestion));
      } else if (
        (e.ctrlKey || e.metaKey) &&
        selectedSuggestion?.type === "service_result" &&
        selectedSuggestion.embed &&
        props.onEmbed
      ) {
        props.onEmbed(selectedSuggestion);
        props.onOpenChange(false);
      } else if (selectedSuggestion) {
        props.onSelect(selectedSuggestion);
        props.onOpenChange(false);
      }
    } else if (
      e.key === " " &&
      searchQuery === "" &&
      scope.type === "writer_posts"
    ) {
      e.preventDefault();
      dismiss(" ");
      props.view.current?.focus();
    } else if (
      e.key === " " &&
      searchQuery === "" &&
      scope.type === "default"
    ) {
      // Space immediately after opening closes the autocomplete
      e.preventDefault();
      props.onOpenChange(false);
      // Insert a space after the @ in the editor
      if (props.view.current) {
        const view = props.view.current;
        const tr = view.state.tr.insertText(" ");
        view.dispatch(tr);
        view.focus();
      }
    }
  };

  if (!props.open || !props.coords) return null;

  const getHeader = (type: Mention["type"], scope?: MentionScope) => {
    // When in a built-in scope, show a back header
    if (
      scope?.type === "identities" ||
      scope?.type === "publications" ||
      scope?.type === "publication" ||
      scope?.type === "service" ||
      scope?.type === "did_services"
    ) {
      return (
        <ScopeHeader
          scope={scope}
          handleScopeChange={() => {
            // When in a service entered from did_services, go back to did_services
            if (scope.type === "service" && scope.scopedDid) {
              handleScopeChange({
                type: "did_services",
                did: scope.scopedDid,
                name: scope.scopedDidName ?? scope.scopedDid,
              });
              // When in a subscoped service, go back to the parent service scope
            } else if (scope.type === "service" && scope.scope) {
              handleScopeChange({
                type: "service",
                serviceUri: scope.serviceUri,
                name: scope.serviceName ?? scope.name,
              });
            } else {
              handleScopeChange({ type: "default" });
            }
          }}
        />
      );
    }
    switch (type) {
      case "did":
        return "People";
      case "publication":
        return "Publications";
      case "post":
        return scope?.type === "writer_posts"
          ? "Your published posts"
          : "Posts";
      case "service":
        return "Services";
      case "service_result":
        return null;
    }
  };

  return (
    <Popover.Root open>
      <Popover.Anchor
        style={{
          top: props.coords.top - 24,
          left: props.coords.left,
          height: 24,
          position: "absolute",
        }}
      />
      <Popover.Portal>
        <Popover.Content
          ref={contentRef}
          align="start"
          sideOffset={4}
          collisionPadding={32}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className={`dropdownMenu portalStyles group/mention-menu z-[60] bg-bg-page
            flex  data-[side=top]:flex-col-reverse flex-col
            p-1 gap-1 text-primary
            border border-border rounded-md shadow-md
            sm:max-w-xs w-[1000px] max-w-(--radix-popover-content-available-width)
          max-h-(--radix-popover-content-available-height)
          overflow-hidden`}
        >
          {/* Dropdown Header - sticky */}
          <div className="flex flex-col items-center gap-2 px-2 py-1 border-b group-data-[side=top]/mention-menu:border-b-0 group-data-[side=top]/mention-menu:border-t border-border-light bg-bg-page sticky top-0 group-data-[side=top]/mention-menu:sticky group-data-[side=top]/mention-menu:bottom-0 group-data-[side=top]/mention-menu:top-auto z-10 shrink-0">
            <div className="flex items-center gap-1 flex-1 min-w-0 text-primary">
              <div className="text-tertiary">
                <SearchTiny className="w-4 h-4 shrink-0" />
              </div>
              <input
                ref={inputRef}
                size={100}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  const value = e.target.value;
                  if (scope.type === "writer_posts" && value.endsWith("]]")) {
                    dismiss(value);
                    props.view.current?.focus();
                    return;
                  }
                  setSearchQuery(value);
                  setSuggestionIndex(0);
                }}
                onKeyDown={handleKeyDown}
                onFocus={() => {
                  if (tookInitialQuery.current) return;
                  tookInitialQuery.current = true;
                  const initial = props.initialQuery?.();
                  if (initial) setSearchQuery((query) => initial + query);
                }}
                onBlur={(e) => {
                  if (scope.type !== "writer_posts") return;
                  const input = e.currentTarget;
                  // The input stays active when the whole window loses focus.
                  if (document.activeElement === input) return;
                  if (contentRef.current?.contains(e.relatedTarget)) {
                    setTimeout(() => input.focus(), 0);
                    return;
                  }
                  dismiss(searchQuery);
                }}
                autoFocus
                placeholder={scopePlaceholder(scope, props.placeholder)}
                className="flex-1 w-full min-w-0 bg-transparent border-none outline-none text-sm placeholder:text-tertiary"
              />
            </div>
          </div>
          <div className="overflow-y-auto flex-1 min-h-0">
            {scope.type === "writer_posts"
              ? sortedSuggestions.length === 0 && (
                  <div
                    role="status"
                    className="text-sm text-tertiary italic px-3 py-1 text-center"
                  >
                    {searchFailed
                      ? "Couldn't search your posts. Try again."
                      : !searchComplete
                        ? "Searching your posts…"
                        : searchQuery.trim()
                          ? "No published posts match. Drafts can't be linked yet."
                          : "No published posts yet. Drafts can't be linked yet."}
                  </div>
                )
              : sortedSuggestions.length === 0 &&
                noResults && (
                  <div className="text-sm text-tertiary italic px-3 py-1 text-center">
                    No results found
                  </div>
                )}
            <ul className="list-none p-0 text-sm flex flex-col group-data-[side=top]/mention-menu:flex-col-reverse">
              {sortedSuggestions.map((result, index) => {
                const prevResult = sortedSuggestions[index - 1];
                const showHeader =
                  index === 0 ||
                  (prevResult && prevResult.type !== result.type);

                const key =
                  result.type === "did"
                    ? result.did
                    : result.type === "service"
                      ? result.serviceUri
                      : result.uri;

                return (
                  <Fragment key={key}>
                    {showHeader && (
                      <>
                        {index > 0 && (
                          <hr className="border-border-light mx-1 my-1" />
                        )}
                        <div className="text-xs text-tertiary font-bold pt-1 px-2">
                          {getHeader(result.type, scope)}
                        </div>
                      </>
                    )}
                    {result.type === "did" ? (
                      <DidResult
                        onClick={() => {
                          props.onSelect(result);
                          props.onOpenChange(false);
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                        displayName={result.displayName}
                        handle={result.handle}
                        avatar={result.avatar}
                        selected={index === suggestionIndex}
                        onServicesClick={
                          hasDidScopableServices
                            ? () => {
                                handleScopeChange({
                                  type: "did_services",
                                  did: result.did,
                                  name: result.displayName || result.handle,
                                });
                              }
                            : undefined
                        }
                      />
                    ) : result.type === "publication" ? (
                      <PublicationResult
                        onClick={() => {
                          props.onSelect(result);
                          props.onOpenChange(false);
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                        pubName={result.name}
                        uri={result.uri}
                        selected={index === suggestionIndex}
                        onPostsClick={() => {
                          handleScopeChange({
                            type: "publication",
                            uri: result.uri,
                            name: result.name,
                          });
                        }}
                      />
                    ) : result.type === "service" ? (
                      <ServiceEntry
                        onClick={() => {
                          if (scope.type === "did_services") {
                            handleScopeChange({
                              type: "service",
                              serviceUri: result.serviceUri,
                              name: result.name,
                              scope: scope.did,
                              serviceName: result.name,
                              scopedDid: scope.did,
                              scopedDidName: scope.name,
                            });
                          } else {
                            handleScopeChange(serviceScopeFromMention(result));
                          }
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                        name={result.name}
                        description={result.description}
                        selected={index === suggestionIndex}
                      />
                    ) : result.type === "service_result" ? (
                      <ServiceSearchResult
                        onClick={() => {
                          props.onSelect(result);
                          props.onOpenChange(false);
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                        name={result.name}
                        description={result.description}
                        labels={result.labels}
                        icon={result.icon}
                        hasEmbed={!!result.embed}
                        onEmbedClick={
                          result.embed && props.onEmbed
                            ? () => {
                                props.onEmbed!(result);
                                props.onOpenChange(false);
                              }
                            : undefined
                        }
                        subscope={result.subscope}
                        onSubscopeClick={
                          result.subscope && scope.type === "service"
                            ? () => {
                                handleScopeChange({
                                  type: "service",
                                  serviceUri: scope.serviceUri,
                                  name: result.name,
                                  scope: result.subscope!.scope,
                                  serviceName: scope.serviceName ?? scope.name,
                                });
                              }
                            : undefined
                        }
                        selected={index === suggestionIndex}
                      />
                    ) : (
                      <PostResult
                        onClick={() => {
                          props.onSelect(result);
                          props.onOpenChange(false);
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                        title={result.title}
                        subtext={
                          scope.type === "writer_posts"
                            ? result.publicationName ?? "Looseleaf"
                            : undefined
                        }
                        selected={index === suggestionIndex}
                      />
                    )}
                  </Fragment>
                );
              })}
            </ul>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Result = (props: {
  result: React.ReactNode;
  subtext?: React.ReactNode;
  icon?: React.ReactNode;
  onClick: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  selected?: boolean;
}) => {
  return (
    <button
      className={`
        menuItem  w-full flex-row! gap-2!
        text-secondary leading-snug text-sm
      ${props.subtext ? "py-1!" : "py-2!"}
        ${props.selected ? "bg-[var(--accent-light)]!" : ""}`}
      onClick={() => {
        props.onClick();
      }}
      onMouseDown={(e) => props.onMouseDown(e)}
    >
      {props.icon}
      <div className="flex flex-col min-w-0 flex-1">
        <div
          className={`flex gap-2 items-center w-full truncate justify-between`}
        >
          {props.result}
        </div>
        {props.subtext && (
          <div className="text-tertiary text-xs font-normal min-w-0 pb-[1px]">
            {props.subtext}
          </div>
        )}
      </div>
    </button>
  );
};

const ScopeButton = (props: {
  onClick: () => void;
  children: React.ReactNode;
}) => {
  return (
    <span
      className="flex flex-row items-center h-full shrink-0 text-xs font-normal text-tertiary hover:text-accent-contrast cursor-pointer"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.onClick();
      }}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {props.children} <ArrowRightTiny className="scale-80" />
    </span>
  );
};

const DidResult = (props: {
  displayName?: string;
  handle: string;
  avatar?: string;
  onClick: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  selected?: boolean;
  onServicesClick?: () => void;
}) => {
  const nameContent = props.displayName ? props.displayName : props.handle;
  return (
    <Result
      icon={
        props.avatar ? (
          <img
            src={props.avatar}
            alt=""
            className="w-5 h-5 rounded-full shrink-0"
          />
        ) : (
          <div className="w-5 h-5 rounded-full bg-border shrink-0" />
        )
      }
      result={
        props.onServicesClick ? (
          <>
            <div className="truncate w-full grow min-w-0">{nameContent}</div>
            <ScopeButton onClick={props.onServicesClick}>Search</ScopeButton>
          </>
        ) : (
          nameContent
        )
      }
      subtext={
        props.displayName && (
          <span className="truncate italic">{`@${props.handle}`}</span>
        )
      }
      onClick={props.onClick}
      onMouseDown={props.onMouseDown}
      selected={props.selected}
    />
  );
};

const PublicationResult = (props: {
  pubName: string;
  uri: string;
  onClick: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  selected?: boolean;
  onPostsClick: () => void;
}) => {
  return (
    <Result
      icon={
        <img
          src={`/api/pub_icon?at_uri=${encodeURIComponent(props.uri)}`}
          alt=""
          className="w-5 h-5 rounded-full shrink-0"
        />
      }
      result={
        <>
          <div className="truncate w-full grow min-w-0">{props.pubName}</div>
          <ScopeButton onClick={props.onPostsClick}>Posts</ScopeButton>
        </>
      }
      onClick={props.onClick}
      onMouseDown={props.onMouseDown}
      selected={props.selected}
    />
  );
};

const PostResult = (props: {
  title: string;
  subtext?: string;
  onClick: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  selected?: boolean;
}) => {
  return (
    <Result
      result={<div className="truncate w-full">{props.title}</div>}
      subtext={props.subtext && <div className="truncate">{props.subtext}</div>}
      onClick={props.onClick}
      onMouseDown={props.onMouseDown}
      selected={props.selected}
    />
  );
};

const ServiceEntry = (props: {
  name: string;
  description?: string;
  onClick: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  selected?: boolean;
}) => {
  return (
    <Result
      result={
        <>
          <div className="truncate w-full grow min-w-0">{props.name}</div>
          <ScopeButton onClick={props.onClick}>Search</ScopeButton>
        </>
      }
      subtext={
        props.description && (
          <span className="truncate italic">{props.description}</span>
        )
      }
      onClick={props.onClick}
      onMouseDown={props.onMouseDown}
      selected={props.selected}
    />
  );
};

const ServiceSearchResult = (props: {
  name: string;
  description?: string;
  labels?: SearchService.MentionLabel[];
  icon?: string;
  hasEmbed?: boolean;
  onEmbedClick?: () => void;
  subscope?: SearchService.SubscopeInfo;
  onSubscopeClick?: () => void;
  onClick: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  selected?: boolean;
}) => {
  const hasActions =
    (props.hasEmbed && props.onEmbedClick) ||
    (props.subscope && props.onSubscopeClick);
  const hasLabels = props.labels && props.labels.length > 0;
  const hasDescription = !!props.description;
  const hasSubtext = hasLabels || hasDescription;
  return (
    <Result
      icon={
        props.icon ? (
          <img
            src={props.icon}
            alt=""
            className="w-5 h-5 rounded-full shrink-0"
          />
        ) : undefined
      }
      result={
        hasActions ? (
          <>
            <div
              className={`grow min-w-0 ${hasSubtext ? "line-clamp-2 whitespace-normal" : "truncate w-full"}`}
            >
              {props.name}
            </div>
            {props.subscope && props.onSubscopeClick && (
              <ScopeButton onClick={props.onSubscopeClick}>
                {props.subscope.label}
              </ScopeButton>
            )}
            {props.hasEmbed && props.onEmbedClick && (
              <ScopeButton onClick={props.onEmbedClick}>Embed</ScopeButton>
            )}
          </>
        ) : (
          <div
            className={`min-w-0 ${hasSubtext ? "line-clamp-2 whitespace-normal" : "truncate w-full"}`}
          >
            {props.name}
          </div>
        )
      }
      subtext={
        hasSubtext ? (
          <div className="flex flex-col gap-0.5">
            {hasLabels && (
              <div className="flex flex-wrap gap-1 items-center text-tertiary text-xs leading-normal">
                {props.labels!.flatMap((label, i) =>
                  label.text
                    ? [
                        ...(i > 0
                          ? [
                              <span
                                key={`sep-${i}`}
                                className="text-border-light"
                              >
                                |
                              </span>,
                            ]
                          : []),
                        <span key={i}>{label.text}</span>,
                      ]
                    : [],
                )}
              </div>
            )}
            {hasDescription && (
              <span className="text-secondary text-xs truncate">
                {props.description}
              </span>
            )}
          </div>
        ) : undefined
      }
      onClick={props.onClick}
      onMouseDown={props.onMouseDown}
      selected={props.selected}
    />
  );
};

const ScopeHeader = (props: {
  scope: MentionScope;
  handleScopeChange: () => void;
}) => {
  if (props.scope.type === "default" || props.scope.type === "writer_posts")
    return;

  const label =
    props.scope.type === "identities"
      ? "People"
      : props.scope.type === "publications"
        ? "Publications"
        : props.scope.type === "publication"
          ? `Posts from ${props.scope.name}`
          : props.scope.type === "did_services"
            ? `Services for ${props.scope.name}`
            : `Results from ${props.scope.name}`;

  return (
    <button
      className="w-full flex flex-row gap-2 pt-1 rounded text-tertiary hover:text-accent-contrast shrink-0 text-xs"
      onClick={() => props.handleScopeChange()}
      onMouseDown={(e) => e.preventDefault()}
    >
      <GoBackTiny className="shrink-0 " />
      <div className="grow w-full truncate text-left">{label}</div>
    </button>
  );
};

export type Mention =
  | {
      type: "did";
      handle: string;
      did: string;
      displayName?: string;
      avatar?: string;
    }
  | { type: "publication"; uri: string; name: string; url: string }
  | {
      type: "post";
      uri: string;
      title: string;
      url: string;
      publicationName?: string | null;
    }
  | {
      type: "service";
      serviceUri: string;
      name: string;
      description?: string;
      canBeScopedToDid?: boolean;
    }
  | {
      type: "service_result";
      uri: string;
      name: string;
      description?: string;
      labels?: SearchService.MentionLabel[];
      href?: string;
      icon?: string;
      embed?: SearchService.EmbedInfo;
      subscope?: SearchService.SubscopeInfo;
    };

type MentionScope =
  | { type: "default" }
  | { type: "writer_posts" }
  | { type: "identities" }
  | { type: "publications" }
  | { type: "publication"; uri: string; name: string }
  | {
      type: "service";
      serviceUri: string;
      name: string;
      scope?: string;
      serviceName?: string;
      scopedDid?: string;
      scopedDidName?: string;
    }
  | { type: "did_services"; did: string; name: string };

const DEFAULT_SCOPE: MentionScope = { type: "default" };
const WRITER_POSTS_SCOPE: MentionScope = { type: "writer_posts" };

function scopePlaceholder(scope: MentionScope, fallback?: string): string {
  switch (scope.type) {
    case "identities":
      return "Search people…";
    case "publications":
      return "Search publications…";
    case "publication":
      return "Search posts…";
    case "writer_posts":
      return "Search your posts…";
    case "service":
      return `Search ${scope.name}...`;
    case "did_services":
      return `Search ${scope.name} with...`;
    default:
      return fallback ?? "Search people & publications…";
  }
}

function serviceScopeFromMention(
  service: Mention & { type: "service" },
): MentionScope {
  if (service.serviceUri === BUILTIN_IDENTITIES.serviceUri)
    return { type: "identities" };
  if (service.serviceUri === BUILTIN_PUBLICATIONS.serviceUri)
    return { type: "publications" };
  return {
    type: "service",
    serviceUri: service.serviceUri,
    name: service.name,
  };
}

const BUILTIN_IDENTITIES: Mention & { type: "service" } = {
  type: "service",
  serviceUri: "builtin:identities",
  name: "Identities",
  description: "Search people on Bluesky",
};
const BUILTIN_PUBLICATIONS: Mention & { type: "service" } = {
  type: "service",
  serviceUri: "builtin:publications",
  name: "Publications",
  description: "Search publications on Leaflet",
};

const bskyAgent = new Agent("https://public.api.bsky.app");

async function searchIdentities(
  query: string,
  limit: number,
): Promise<Mention[]> {
  const result = await bskyAgent.searchActorsTypeahead({ q: query, limit });
  return result.data.actors.map((actor) => ({
    type: "did" as const,
    handle: actor.handle,
    did: actor.did,
    displayName: actor.displayName,
    avatar: actor.avatar,
  }));
}

async function searchPublications(
  query: string,
  limit: number,
): Promise<Mention[]> {
  const publications = await callRPC(`search_publication_names`, {
    query,
    limit,
  });
  return publications.result.publications.map((p) => ({
    type: "publication" as const,
    uri: p.uri,
    name: p.name,
    url: p.url,
  }));
}

async function searchWriterPosts(query: string): Promise<Mention[]> {
  const response = await callRPC(`search_writer_documents`, {
    query,
    limit: 20,
  });
  // The RPC client resolves with an error body rather than throwing.
  if (!response.result) throw new Error("Failed to search posts");
  return response.result.documents.map((d) => ({
    type: "post" as const,
    uri: d.uri,
    title: d.title,
    url: atUriToUrl(d.uri),
    publicationName: d.publicationName,
  }));
}

const EMPTY_SERVICES: Array<Mention> = [];
function useMentionServices(enabled: boolean): Array<Mention> {
  const { data } = useSWR(
    enabled ? "mention_services" : null,
    async () => {
      try {
        const result = await callRPC(`get_user_mention_services`, {});
        return result.result.services
          .map(
            (s: {
              uri: string;
              name: string;
              description?: string;
              canBeScopedToDid?: boolean;
            }) => ({
              type: "service" as const,
              serviceUri: s.uri,
              name: s.name,
              description: s.description,
              canBeScopedToDid: s.canBeScopedToDid,
            }),
          )
          .sort((a: { name: string }, b: { name: string }) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
          );
      } catch {
        return EMPTY_SERVICES;
      }
    },
    { revalidateOnFocus: false, revalidateOnReconnect: false },
  );
  return data || EMPTY_SERVICES;
}

function useMentionSuggestions(
  query: string | null,
  open: boolean,
  initialScope: MentionScope,
) {
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [results, setSuggestions] = useState<Array<Mention>>([]);
  const [scope, setScope] = useState<MentionScope>(initialScope);
  const [searchComplete, setSearchComplete] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  // Results lag the query, so a quick Enter could otherwise pick a post that
  // doesn't match what was typed.
  const suggestions = useMemo(() => {
    if (scope.type !== "writer_posts") return results;
    const text = (query ?? "").trim().toLowerCase();
    return results.filter(
      (r) => r.type === "post" && r.title.toLowerCase().includes(text),
    );
  }, [results, scope, query]);
  const externalServices = useMentionServices(
    open && initialScope.type !== "writer_posts",
  );
  const allServices = useMemo(
    () =>
      externalServices.length > 0
        ? [BUILTIN_IDENTITIES, BUILTIN_PUBLICATIONS, ...externalServices]
        : EMPTY_SERVICES,
    [externalServices],
  );
  const hasServices = allServices.length > 0;
  const didScopableServices = useMemo(
    () =>
      externalServices.filter(
        (s) => s.type === "service" && s.canBeScopedToDid,
      ),
    [externalServices],
  );
  const hasDidScopableServices = didScopableServices.length > 0;

  // Clear suggestions immediately when scope changes
  const setScopeAndClear = useCallback((newScope: MentionScope) => {
    setSuggestions([]);
    setScope(newScope);
  }, []);

  useEffect(() => {
    let stale = false;
    setSearchComplete(false);
    setSearchFailed(false);
    // DID services scope: show DID-scopable services filtered locally
    if (scope.type === "did_services") {
      const filtered = didScopableServices.filter((s) =>
        s.type === "service"
          ? s.name.toLowerCase().includes((query || "").toLowerCase())
          : true,
      );
      setSuggestions(filtered);
      setSearchComplete(true);
      return;
    }

    // Default scope with services: show local filter instantly, debounce network fallback
    if (hasServices && scope.type === "default") {
      const filtered = allServices.filter((s) =>
        s.type === "service"
          ? s.name.toLowerCase().includes((query || "").toLowerCase())
          : true,
      );
      setSuggestions(filtered);
      setSearchComplete(true);

      // If local filter found matches, no need for network search
      if (!query || filtered.length > 0) return;
      setSearchComplete(false);
    }

    const handler = setTimeout(async () => {
      if (stale || !open) return;

      let results: Array<Mention>;

      if (scope.type === "writer_posts") {
        try {
          results = await searchWriterPosts(query || "");
        } catch {
          if (stale) return;
          setSuggestions([]);
          setSearchFailed(true);
          return;
        }
      } else if (scope.type === "identities") {
        results = await searchIdentities(query || "", 10);
      } else if (scope.type === "publications") {
        results = await searchPublications(query || "", 10);
      } else if (scope.type === "publication") {
        // Search within a specific publication's documents
        const documents = await callRPC(`search_publication_documents`, {
          publication_uri: scope.uri,
          query: query || "",
          limit: 10,
        });
        results = (documents?.result?.documents ?? []).map((d) => ({
          type: "post" as const,
          uri: d.uri,
          title: d.title,
          url: d.url,
        }));
      } else if (scope.type === "service") {
        const res = await callRPC(`proxy_mention_search`, {
          service_uri: scope.serviceUri,
          search: query || "",
          ...(scope.scope ? { scope: scope.scope } : {}),
        });
        const items: SearchService.Result[] = res?.result?.results ?? [];
        results = items.map((r) => ({
          type: "service_result" as const,
          uri: r.uri,
          name: r.name,
          description: r.description,
          labels: r.labels,
          href: r.href,
          icon: r.icon,
          embed: r.embed,
          subscope: r.subscope,
        }));
      } else if (hasServices) {
        // Default scope with services: local filter showed no matches, fall back to identity search
        results = await searchIdentities(query || "", 10);
      } else {
        // Default scope, no services: search people & publications together
        const [identities, publications] = await Promise.all([
          searchIdentities(query || "", 8),
          searchPublications(query || "", 8),
        ]);
        results = [...identities, ...publications];
      }

      if (!stale) {
        setSuggestions(results);
        setSearchComplete(true);
      }
    }, 300);

    return () => {
      stale = true;
      clearTimeout(handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, scope, open, hasServices, allServices, didScopableServices]);

  useEffect(() => {
    if (suggestionIndex > suggestions.length - 1) {
      setSuggestionIndex(Math.max(0, suggestions.length - 1));
    }
  }, [suggestionIndex, suggestions.length]);

  return {
    suggestions,
    suggestionIndex,
    setSuggestionIndex,
    scope,
    setScope: setScopeAndClear,
    searchComplete,
    searchFailed,
    hasDidScopableServices,
  };
}
