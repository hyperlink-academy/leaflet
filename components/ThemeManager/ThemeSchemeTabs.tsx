import { useEffect } from "react";
import { ButtonPrimary } from "components/Buttons";
import { ToggleGroup } from "components/ToggleGroup";
import type { ThemeSchemeState } from "./useThemeEditor";

// Switches a theme editor between the light and dark sides of a theme, and
// shows the document behind it in whichever one is open.
export function ThemeSchemeTabs(props: {
  state: ThemeSchemeState;
  // For a theme only the viewer sees.
  personal?: boolean;
  children: React.ReactNode;
}) {
  let { scheme, setScheme, hasDark, addDark, removeDark } = props.state;

  useEffect(() => {
    let { dataset } = document.documentElement;
    dataset.themeScheme = scheme;
    return () => {
      delete dataset.themeScheme;
    };
  }, [scheme]);

  return (
    <div className="themeSchemeTabs flex flex-col gap-2 w-full">
      <ToggleGroup
        fullWidth
        value={scheme}
        onChange={setScheme}
        options={[
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
      />
      {scheme === "dark" && !hasDark ? (
        <div className="themeAddDark flex flex-col gap-2 p-3 text-sm text-[#595959] border border-[#CCCCCC] rounded-md bg-white">
          <p>
            {props.personal
              ? "In dark mode you see your light theme. Add dark colors to use then instead."
              : "Readers in dark mode see your light theme. Add dark colors to give them their own."}
          </p>
          <ButtonPrimary fullWidth type="button" onClick={addDark}>
            Add Dark Theme
          </ButtonPrimary>
        </div>
      ) : (
        <>
          {props.children}
          {scheme === "dark" && removeDark && (
            <button
              type="button"
              onClick={removeDark}
              className="self-end px-2 py-0.5 text-xs text-[#595959] hover:text-[#272727] border border-[#CCCCCC] rounded-md bg-white"
            >
              Remove Dark Theme
            </button>
          )}
        </>
      )}
    </div>
  );
}
