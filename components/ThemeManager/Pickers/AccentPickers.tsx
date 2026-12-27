"use client";

import { pickers } from "../ThemeSetter";
import type { PageThemeColors, ThemeColors } from "../themeColors";
import type { ThemeEditor } from "../useThemeEditor";
import { ColorPicker } from "./ColorPicker";

export const AccentPickers = (props: {
  editor: ThemeEditor<ThemeColors> | ThemeEditor<PageThemeColors>;
  openPicker: pickers;
  setOpenPicker: (thisPicker: pickers) => void;
}) => {
  let { colors, setColor } = props.editor;

  return (
    <>
      <div
        className="themeLeafletControls text-accent-2 flex flex-col gap-2 h-full  bg-bg-leaflet p-2 rounded-md border border-accent-2 shadow-[0_0_0_1px_rgb(var(--accent-1))]"
        style={{
          backgroundColor: "rgba(var(--accent-1), 0.5)",
        }}
      >
        <ColorPicker
          label="Accent"
          value={colors.accent1}
          setValue={setColor("accent1")}
          thisPicker={"accent-1"}
          openPicker={props.openPicker}
          setOpenPicker={props.setOpenPicker}
          closePicker={() => props.setOpenPicker("null")}
        />
        <ColorPicker
          label="Text on Accent"
          value={colors.accent2}
          setValue={setColor("accent2")}
          thisPicker={"accent-2"}
          openPicker={props.openPicker}
          setOpenPicker={props.setOpenPicker}
          closePicker={() => props.setOpenPicker("null")}
        />
      </div>
    </>
  );
};
