import { notFound } from "next/navigation";
import { getIdentityData } from "actions/getIdentityData";
import { isAdminIdentity } from "src/adminAllowlist";
import { AdminDeleteAccount } from "./AdminDeleteAccount";

// Deleting a large repo's records one batch at a time can take a while.
export const maxDuration = 300;

export const metadata = {
  title: "Delete account",
};

export default async function DeleteAccountPage() {
  let identity = await getIdentityData();
  // 404 rather than a login/denied screen so the route stays invisible to
  // non-admins.
  if (!isAdminIdentity(identity?.id)) notFound();

  return <AdminDeleteAccount />;
}
