"use client";

import { useState } from "react";
import { useDebouncedEffect } from "src/hooks/useDebouncedEffect";
import { DashboardPageLayout } from "components/PageLayouts/DashboardPageLayout";
import { PublishedPostsList } from "../PublishedPostsLists";
import { NewDraftActionButton } from "../NewDraftButton";
import {
  usePublicationData,
  useNormalizedPublicationRecord,
} from "../PublicationSWRProvider";
import type { PublishedPostsSort } from "src/utils/publishedPostsSearch";
import { PostsControls } from "./PostsControls";

export default function PostsPage() {
  let { data } = usePublicationData();
  let record = useNormalizedPublicationRecord();
  let pubUri = data?.publication?.uri || "";

  let [searchValue, setSearchValue] = useState("");
  let [debouncedSearchValue, setDebouncedSearchValue] = useState("");
  useDebouncedEffect(() => setDebouncedSearchValue(searchValue), 200, [
    searchValue,
  ]);

  let [sort, setSort] = useState<PublishedPostsSort>("newest");
  let hasPosts = !!data?.documents?.length;

  const showPageBackground = !!record?.theme?.showPageBackground;

  return (
    <DashboardPageLayout
      scrollKey={`dashboard-${pubUri}-Posts`}
      pageTitle="Posts"
      mobileActions={<NewDraftActionButton publication={pubUri} compact />}
      publication={pubUri}
      controls={
        hasPosts && (
          <PostsControls
            searchValue={searchValue}
            setSearchValue={setSearchValue}
            sort={sort}
            setSort={setSort}
            hasBackgroundImage={!!record?.theme?.backgroundImage}
          />
        )
      }
      hasSearch={hasPosts}
      showHeader={hasPosts}
    >
      <PublishedPostsList
        searchValue={debouncedSearchValue}
        sort={sort}
        clearSearch={() => {
          setSearchValue("");
          setDebouncedSearchValue("");
        }}
        showPageBackground={showPageBackground}
      />
    </DashboardPageLayout>
  );
}
