-- post_paths --------------------------------------------------------------------
-- Every path a publication's posts have claimed, current and past. The primary
-- key is what makes a path belong to one post at a time; a post's current path
-- is the `path` in its record, and its other rows are old links that still
-- resolve to it.
--
-- `leaflet` is the draft that owns the claim, so a path can be held before
-- there is a document (a scheduled post, a publish being retried) and after it
-- is gone (an unpublished post, whose draft gets the path back when it is
-- published again).
create table "public"."post_paths" (
    "publication" text not null,
    "path" text not null,
    "document" text,
    "leaflet" uuid,
    "created_at" timestamp with time zone not null default now()
);

alter table "public"."post_paths" enable row level security;

CREATE UNIQUE INDEX post_paths_pkey ON public.post_paths USING btree (publication, path);
alter table "public"."post_paths" add constraint "post_paths_pkey" PRIMARY KEY using index "post_paths_pkey";
CREATE INDEX post_paths_document_idx ON public.post_paths USING btree (document);
CREATE INDEX post_paths_leaflet_idx ON public.post_paths USING btree (leaflet);

alter table "public"."post_paths" add constraint "post_paths_publication_fkey" FOREIGN KEY (publication) REFERENCES publications(uri) ON UPDATE CASCADE ON DELETE CASCADE;
alter table "public"."post_paths" add constraint "post_paths_document_fkey" FOREIGN KEY (document) REFERENCES documents(uri) ON UPDATE CASCADE ON DELETE SET NULL;
alter table "public"."post_paths" add constraint "post_paths_leaflet_fkey" FOREIGN KEY (leaflet) REFERENCES permission_tokens(id) ON UPDATE CASCADE ON DELETE SET NULL;

alter table "public"."post_paths" add constraint "post_paths_path_check" CHECK (path LIKE '/_%');

-- Losing both the document and the draft leaves nothing that could use the
-- path, so the claim goes with the second of them.
create function public.release_unowned_post_path() returns trigger
language plpgsql set search_path = '' as $$
begin
    delete from public.post_paths
    where publication = new.publication and path = new.path;
    return null;
end;
$$;

create trigger release_unowned_post_path
after insert or update on public.post_paths
for each row when (new.document is null and new.leaflet is null)
execute function public.release_unowned_post_path();
