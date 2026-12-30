// Whether links are repaired without anyone asking: for accounts linking to a
// publication when its owner migrates, and at sign-in for accounts an earlier
// repair couldn't write to. Off unless PUBLICATION_LINK_AUTO_REPAIR=on. Events
// sent by hand don't depend on it.
export function autoRepairEnabled(): boolean {
  return process.env.PUBLICATION_LINK_AUTO_REPAIR === "on";
}
