// Join code from an invite link opened before the user was signed in; consumed after sign-in.
let pendingCode: string | null = null;

export function setPendingJoinCode(code: string): void {
  pendingCode = code;
}

export function takePendingJoinCode(): string | null {
  const code = pendingCode;
  pendingCode = null;
  return code;
}
