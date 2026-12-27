"use client";
import { SettingsSection, ToggleSetting } from "components/SettingsLayout";
import { AccountEmailForm } from "components/AccountEmailForm";
import { useReaderFollowsPostTheme } from "src/hooks/useReaderFollowsPostTheme";
import { DomainTab } from "./domains/DomainTab";

export function GeneralTab() {
  let { followsPostTheme, setFollowsPostTheme } = useReaderFollowsPostTheme();
  return (
    <>
      <SettingsSection title="Account">
        <AccountEmailForm />
      </SettingsSection>
      <SettingsSection title="Reader">
        <ToggleSetting
          label="Match the post's theme"
          helpText="While you read a post, the whole reader takes on its colors. Turn this off to keep your own."
          toggle={followsPostTheme}
          onToggle={() => setFollowsPostTheme(!followsPostTheme)}
        />
      </SettingsSection>
      <DomainTab />
    </>
  );
}
