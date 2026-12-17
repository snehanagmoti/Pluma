import axios from "axios";
import { clearSession } from "./session";

// Same-origin by default ("/api"): the API serves the client in production and
// Vite proxies /api in development, so session cookies stay first-party.
const API = axios.create({
  baseURL: import.meta.env.VITE_API_URL || import.meta.env.REACT_APP_API_URL || "/api",
  timeout: 20000,
  withCredentials: true,
});

API.interceptors.request.use(config => {
  if (String(config.url || "").startsWith("/ai/")) config.timeout = 180000;
  return config;
});

const NO_REFRESH = ["/auth/login", "/auth/register", "/auth/google", "/auth/refresh", "/auth/logout"];

// Only one refresh request at a time; concurrent 401s wait for the same one.
let refreshing = null;
export const refreshSession = () => {
  if (!refreshing) {
    refreshing = API.post("/auth/refresh", null, { _skipRefresh: true })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
};

const redirectToLogin = () => {
  clearSession();
  if (!["/login", "/register"].includes(window.location.pathname)) window.location.assign("/login");
};

API.interceptors.response.use(
  response => response,
  async error => {
    const original = error.config || {};
    const status = error.response?.status;
    const url = String(original.url || "");
    if (status !== 401 || original._skipRefresh || original._retried || NO_REFRESH.some(path => url.startsWith(path))) {
      if (status === 401 && url.startsWith("/auth/refresh")) redirectToLogin();
      return Promise.reject(error);
    }
    try {
      await refreshSession();
    } catch (refreshError) {
      redirectToLogin();
      return Promise.reject(refreshError);
    }
    original._retried = true;
    return API(original);
  }
);

export const logout = async ({ everywhere = false } = {}) => {
  try {
    await API.post(everywhere ? "/auth/logout-all" : "/auth/logout");
  } catch {
    // Signing out locally must work even if the network call fails.
  }
  clearSession();
  window.dispatchEvent(new Event("pluma:logout"));
};

export default API;
