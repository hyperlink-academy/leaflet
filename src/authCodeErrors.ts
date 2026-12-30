export type AuthCodeError = "invalid_code" | "code_expired";

export const AUTH_CODE_ERROR_MESSAGES: Record<AuthCodeError, string> = {
  invalid_code: "Incorrect code!",
  code_expired:
    "That code is no longer valid. Wait a minute, then go back and request a new one.",
};
