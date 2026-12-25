/** What "Change password" answers; the words for each are built on the server in the reader's language. */
export type PasswordErrorCode = "wrong" | "short" | "mismatch" | "same" | "limited" | "failed";
export type PasswordChangeState = { code?: PasswordErrorCode; done?: true };
