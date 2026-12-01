import { auth } from "./firebase";

export async function getAuthTokenOrWait(forceRefresh = false): Promise<string | null> {
  try {
    if (typeof auth.authStateReady === "function") {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);
    }
    const user = auth.currentUser;
    if (!user) return null;
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  let token = await getAuthTokenOrWait(false);
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  let res = await fetch(input, {
    ...init,
    headers,
  });

  // If unauthorized, attempt one token refresh and retry
  if (res.status === 401 && auth.currentUser) {
    token = await getAuthTokenOrWait(true);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
      res = await fetch(input, {
        ...init,
        headers,
      });
    }
  }

  return res;
}

