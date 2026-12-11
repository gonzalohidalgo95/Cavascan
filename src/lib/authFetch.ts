import { auth, getAppCheckTokenSafe } from "./firebase";
import { getClientTimezone, getOrCreateDeviceUuid } from "./deviceIdentity";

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
  const appCheckToken = await getAppCheckTokenSafe();
  if (appCheckToken) {
    headers.set("X-Firebase-AppCheck", appCheckToken);
  }
  const deviceUuid = getOrCreateDeviceUuid();
  if (deviceUuid) {
    headers.set("X-Device-UUID", deviceUuid);
  }
  const tz = getClientTimezone();
  if (tz) {
    headers.set("X-Client-TZ", tz);
  }

  let res = await fetch(input, {
    ...init,
    headers,
  });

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
