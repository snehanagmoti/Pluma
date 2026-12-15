// Client-side view of the signed-in user.
//
// Authentication itself lives in httpOnly cookies that scripts cannot read;
// localStorage only caches the public profile so the UI can render instantly.
const USER_KEY = "user";
const LEGACY_TOKEN_KEY = "token";

// Older builds kept a bearer token in localStorage; never leave one behind.
localStorage.removeItem(LEGACY_TOKEN_KEY);

export const getStoredUser = () => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
};

export const storeUser = user => {
  const { token: _token, refreshToken: _refresh, message: _message, ...profile } = user || {};
  localStorage.setItem(USER_KEY, JSON.stringify(profile));
};

export const clearSession = () => {
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(LEGACY_TOKEN_KEY);
};
