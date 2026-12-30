"use client";
import { ArrowDownTiny } from "components/Icons/ArrowDownTiny";
import { SortSmall } from "components/Icons/SortSmall";
import { Menu, RadioMenuGroup, RadioMenuItem } from "components/Menu";
import { SearchInput } from "components/PageLayouts/PageSearch";
import type { PublishedPostsSort } from "src/utils/publishedPostsSearch";

const SORT_LABELS: Record<PublishedPostsSort, string> = {
  newest: "Newest",
  oldest: "Oldest",
  title: "A to Z",
};

export function PostsControls(props: {
  searchValue: string;
  setSearchValue: (value: string) => void;
  sort: PublishedPostsSort;
  setSort: (sort: PublishedPostsSort) => void;
  hasBackgroundImage: boolean;
}) {
  return (
    <div className="searchControls w-full flex sm:gap-4 gap-2 items-center">
      <SearchInput
        label="Search posts"
        searchValue={props.searchValue}
        setSearchValue={props.setSearchValue}
        hasBackgroundImage={props.hasBackgroundImage}
      />
      <Menu
        asChild
        align="end"
        trigger={
          <button
            type="button"
            aria-label={`Sort posts: ${SORT_LABELS[props.sort]}`}
            className="flex shrink-0 items-center gap-1 text-sm text-secondary sm:text-tertiary"
          >
            <SortSmall className="sm:hidden" />
            <span className="hidden sm:inline">
              Sort: {SORT_LABELS[props.sort]}
            </span>
            <ArrowDownTiny className="hidden sm:block" />
          </button>
        }
      >
        <RadioMenuGroup
          value={props.sort}
          onValueChange={(v) => props.setSort(v as PublishedPostsSort)}
        >
          {(Object.keys(SORT_LABELS) as PublishedPostsSort[]).map((key) => (
            <RadioMenuItem key={key} value={key} selected={key === props.sort}>
              {SORT_LABELS[key]}
            </RadioMenuItem>
          ))}
        </RadioMenuGroup>
      </Menu>
    </div>
  );
}
