import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { refreshSession } from "../config/axios";

// One shared Socket.IO connection per tab. It authenticates with the same
// httpOnly session cookie as the REST API (the socket lives under /api), and
// when the short-lived access token expires it refreshes the session and
// reconnects. The server stays the source of truth: screens refetch on
// (re)connect, so events missed while offline are never lost.
const MAX_AUTH_RETRIES = 3;
let socket = null;
let authRetries = 0;

const socketOrigin = () => {
  const base = import.meta.env.VITE_API_URL || "";
  return /^https?:\/\//.test(base) ? new URL(base).origin : undefined;
};

const reauthenticate = async () => {
  if (authRetries >= MAX_AUTH_RETRIES) return;
  authRetries += 1;
  try {
    await refreshSession();
    socket?.connect();
  } catch {
    // Signed out: the REST layer redirects to the login page.
  }
};

export const getSocket = () => {
  if (!socket) {
    socket = io(socketOrigin(), {
      path: "/api/socket.io",
      withCredentials: true,
      transports: ["websocket", "polling"],
      autoConnect: false,
    });
    socket.on("connect", () => { authRetries = 0; });
    socket.on("connect_error", error => { if (error.message === "unauthorized") reauthenticate(); });
    // The server disconnects sockets whose access token expired.
    socket.on("disconnect", reason => { if (reason === "io server disconnect") reauthenticate(); });
  }
  if (!socket.connected && !socket.active) socket.connect();
  return socket;
};

export const closeSocket = () => {
  socket?.disconnect();
  socket = null;
};

if (typeof window !== "undefined") window.addEventListener("pluma:logout", closeSocket);

// Subscribes to a server event for the lifetime of a component.
export const useSocketEvent = (event, handler) => {
  const handlerRef = useRef(handler);
  useEffect(() => { handlerRef.current = handler; }, [handler]);
  useEffect(() => {
    const target = getSocket();
    const listener = payload => handlerRef.current(payload);
    target.on(event, listener);
    return () => target.off(event, listener);
  }, [event]);
};

// True while the realtime connection is up. Screens poll slowly only while
// it is down, and refetch when it comes back.
export const useSocketConnected = () => {
  const [connected, setConnected] = useState(() => Boolean(socket?.connected));
  useEffect(() => {
    const target = getSocket();
    const up = () => setConnected(true);
    const down = () => setConnected(false);
    target.on("connect", up);
    target.on("disconnect", down);
    setConnected(target.connected);
    return () => { target.off("connect", up); target.off("disconnect", down); };
  }, []);
  return connected;
};
