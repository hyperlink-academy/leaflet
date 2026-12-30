"use client";
import { confirmEmailLogin } from "actions/emailAuth";
import { EmailConfirm } from "components/Subscribe/EmailSubscribe";
import { useToaster } from "components/Toast";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { AUTH_CODE_ERROR_MESSAGES } from "src/authCodeErrors";

// The redirect comes from the link that opened this page and is assigned to
// window.location, where a javascript: URL would run on the main site.
function httpUrlOrNull(value: string | null): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}

export function LoginConfirmForm() {
  let params = useSearchParams();
  let toaster = useToaster();
  let token = params.get("token");
  let email = params.get("email") ?? "";
  // Absolute by contract (the email-login route always sets it); the origin
  // fallback is applied in the handlers below — where window is defined — so
  // confirmEmailLogin never hands postAuthRedirect a relative URL.
  let redirectParam = httpUrlOrNull(params.get("redirect"));
  let action = params.get("action");
  let [loading, setLoading] = useState(false);

  let onSubmit = async (code: string) => {
    if (!token) return;
    setLoading(true);
    let redirect = redirectParam || window.location.origin;
    let res = await confirmEmailLogin(token, code, redirect, action);
    if (!res.ok) {
      setLoading(false);
      toaster({
        content: (
          <div className="font-bold">{AUTH_CODE_ERROR_MESSAGES[res.error]}</div>
        ),
        type: "error",
      });
      return;
    }
    window.location.href = res.value.url;
  };

  return (
    <EmailConfirm
      autoFocus
      emailValue={email}
      loading={loading}
      onSubmit={onSubmit}
      onBack={() => {
        window.location.href = redirectParam || window.location.origin;
      }}
    />
  );
}
