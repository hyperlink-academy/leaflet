import { NextRequest, NextResponse } from "next/server";
import { getStripe } from "stripe/client";
import { recordProSubscription } from "src/proSubscription.server";
import { requestOrigin } from "src/utils/requestOrigin";
import { sameOriginRedirect } from "src/utils/sameOriginRedirect";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("session_id");
  const redirectUrl = sameOriginRedirect(
    req.nextUrl.searchParams.get("return"),
    requestOrigin(req),
  );

  if (!sessionId) return NextResponse.redirect(redirectUrl);

  try {
    const session = await getStripe().checkout.sessions.retrieve(sessionId, {
      expand: ["subscription"],
    });
    const sub =
      typeof session.subscription === "object" ? session.subscription : null;
    // Ahead of the webhook, so Pro is on by the time the reader lands.
    if (session.client_reference_id && sub)
      await recordProSubscription(sub, session.client_reference_id);
  } catch (err) {
    console.error("Error processing checkout success:", err);
  }

  redirectUrl.searchParams.set("upgrade", "success");
  return NextResponse.redirect(redirectUrl);
}
