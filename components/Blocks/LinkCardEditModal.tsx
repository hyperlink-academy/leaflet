import { useState } from "react";
import { useEntity, useReplicache } from "src/replicache";
import { linkCardChanges, linkHostname } from "src/utils/linkCardText";
import { Modal } from "components/Modal";
import { InputWithLabel } from "components/Input";
import { EditTiny } from "components/Icons/EditTiny";
import {
  ButtonPrimary,
  ButtonSecondary,
  ButtonTertiary,
} from "components/Buttons";

export function LinkCardEditModal(props: { entityID: string }) {
  let [open, setOpen] = useState(false);
  let stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    // React events bubble out of the portal into the block, which would treat
    // them as selection, dragging and shortcuts (Cmd-Z included).
    <div
      className="contents"
      onKeyDown={(e) => {
        // On the focused trigger, only Enter would also act on the block.
        let inDialog = (e.target as Element).closest('[role="dialog"]');
        if (inDialog || e.key === "Enter") e.stopPropagation();
      }}
      onMouseDown={stop}
      onPointerDown={stop}
      onTouchStart={stop}
      onClick={stop}
    >
      <Modal
        sheetOnMobile
        asChild
        trigger={
          <button type="button" aria-label="Edit link">
            <EditTiny />
          </button>
        }
        title="Edit Link"
        open={open}
        onOpenChange={setOpen}
      >
        <LinkCardEditForm
          entityID={props.entityID}
          onClose={() => setOpen(false)}
        />
      </Modal>
    </div>
  );
}

function LinkCardEditForm(props: { entityID: string; onClose: () => void }) {
  let { rep, undoManager } = useReplicache();
  let preview = useEntity(props.entityID, "link/preview");
  let current = {
    url: useEntity(props.entityID, "link/url")?.data.value ?? "",
    title: useEntity(props.entityID, "link/title")?.data.value ?? "",
    description:
      useEntity(props.entityID, "link/description")?.data.value ?? "",
  };
  // Untouched fields stay out of the draft and keep following the live card.
  let [draft, setDraft] = useState<Partial<typeof current>>({});
  let [removeImage, setRemoveImage] = useState(false);
  let [invalidUrl, setInvalidUrl] = useState(false);
  let values = { ...current, ...draft };

  let save = async () => {
    if (!rep) return;
    let changes = linkCardChanges(current, draft);
    if (!changes) {
      setInvalidUrl(true);
      return;
    }
    let { url, title, description } = changes;
    await undoManager.withUndoGroup(async () => {
      if (url !== undefined)
        await rep.mutate.assertFact({
          entity: props.entityID,
          attribute: "link/url",
          data: { type: "string", value: url },
        });
      if (title !== undefined)
        await rep.mutate.assertFact({
          entity: props.entityID,
          attribute: "link/title",
          data: { type: "string", value: title },
        });
      if (description !== undefined)
        await rep.mutate.assertFact({
          entity: props.entityID,
          attribute: "link/description",
          data: { type: "string", value: description },
        });
      if (removeImage && preview)
        await rep.mutate.retractFact({ factID: preview.id });
    });
    props.onClose();
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-3 sm:w-[360px]"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <InputWithLabel
        autoFocus
        label="Title"
        value={values.title}
        placeholder={linkHostname(values.url)}
        onChange={(e) => setDraft({ ...draft, title: e.currentTarget.value })}
      />
      <InputWithLabel
        textarea
        rows={3}
        label="Description"
        value={values.description}
        onChange={(e) =>
          setDraft({ ...draft, description: e.currentTarget.value })
        }
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="flex flex-col gap-1">
        <InputWithLabel
          type="url"
          label="URL"
          value={values.url}
          aria-invalid={invalidUrl}
          onChange={(e) => {
            setInvalidUrl(false);
            setDraft({ ...draft, url: e.currentTarget.value });
          }}
        />
        {invalidUrl && (
          <div role="alert" className="text-sm text-accent-contrast">
            Enter a valid URL
          </div>
        )}
      </div>
      {preview && (
        <div className="flex gap-3 items-center">
          {!removeImage && (
            <img
              src={preview.data.src}
              alt=""
              className="w-16 h-12 object-cover rounded-md border border-border"
            />
          )}
          <ButtonTertiary
            type="button"
            compact
            onClick={() => setRemoveImage(!removeImage)}
          >
            {removeImage ? "Keep image" : "Remove image"}
          </ButtonTertiary>
        </div>
      )}
      <div className="flex gap-2 justify-end">
        <ButtonSecondary type="button" compact onClick={props.onClose}>
          Cancel
        </ButtonSecondary>
        <ButtonPrimary type="submit" compact>
          Save
        </ButtonPrimary>
      </div>
    </form>
  );
}
