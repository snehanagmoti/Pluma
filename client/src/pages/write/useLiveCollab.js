import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { QuillBinding } from "y-quill";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { getSocket } from "../../realtime/socket";

const REMOTE = "remote";
const COLORS = ["#e85d2a", "#2a7de8", "#1f9d6b", "#a33ad6", "#d6a21f", "#d63a7a", "#2bb3c0"];
const colorFor = id => COLORS[[...String(id)].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % COLORS.length];
const SYNC_WAIT_MS = 4000;

// Live co-writing for one chapter. Edits are Yjs updates relayed by the
// server to everyone in the chapter; Yjs merges them so all editors end up
// with the same text, whatever order updates arrive in.
//
// The server names one editor the leader. The leader seeds the shared text
// from the saved chapter and is the only one that autosaves, so co-writers
// never hit save conflicts. Everyone else waits for the current text before
// they can type.
export default function useLiveCollab({ bookId, chapterId, quillRef, enabled, user }) {
  const [state, setState] = useState({ active: false, leader: true, ready: true, peers: [] });
  const sessionRef = useRef(null);
  // The editor component can replace its Quill instance (remounts, strict
  // mode); the session restarts on the new one when that happens.
  const [editorGeneration, setEditorGeneration] = useState(0);

  useEffect(() => {
    if (!enabled || !bookId || !chapterId) {
      setState({ active: false, leader: true, ready: true, peers: [] });
      return undefined;
    }
    const quill = quillRef.current?.getEditor?.();
    if (!quill) return undefined;
    const socket = getSocket();
    const doc = new Y.Doc();
    const text = doc.getText("quill");
    const awareness = new Awareness(doc);
    awareness.setLocalStateField("user", { name: user?.username || "Writer", color: colorFor(user?._id) });
    let binding = null;
    let disposed = false;
    let syncTimer = null;
    const peers = new Map(); // socketId -> username

    const publish = patch => { if (!disposed) setState(current => ({ ...current, ...patch, peers: [...new Set(peers.values())] })); };
    const bind = () => {
      if (binding || disposed) return;
      binding = new QuillBinding(text, quill, awareness);
      quill.enable(true);
      clearTimeout(syncTimer);
      publish({ ready: true });
    };
    const seedFromEditor = () => {
      if (text.length === 0) text.applyDelta(quill.getContents().ops);
      bind();
    };

    const onDocUpdate = (update, origin) => {
      if (origin !== REMOTE) socket.emit("collab:update", { chapterId, update });
    };
    const onAwareness = ({ added, updated, removed }, origin) => {
      if (origin === REMOTE) return;
      const changed = [...added, ...updated, ...removed];
      socket.emit("collab:awareness", { chapterId, update: encodeAwarenessUpdate(awareness, changed) });
    };
    doc.on("update", onDocUpdate);
    awareness.on("update", onAwareness);

    const mine = payload => payload?.chapterId === chapterId;
    const applyRemote = payload => {
      if (!mine(payload)) return;
      Y.applyUpdate(doc, new Uint8Array(payload.update), REMOTE);
    };
    const onSync = payload => {
      if (!mine(payload)) return;
      applyRemote(payload);
      bind();
    };
    const onRemoteAwareness = payload => { if (mine(payload)) applyAwarenessUpdate(awareness, new Uint8Array(payload.update), REMOTE); };
    const onPeerJoined = payload => {
      if (!mine(payload)) return;
      peers.set(payload.from, payload.user?.username || "Writer");
      publish({});
      // Bring the newcomer up to date: our document and our cursor.
      if (binding) socket.emit("collab:sync", { chapterId, to: payload.from, update: Y.encodeStateAsUpdate(doc) });
      socket.emit("collab:awareness", { chapterId, update: encodeAwarenessUpdate(awareness, [doc.clientID]) });
    };
    const onPeerLeft = payload => {
      if (!mine(payload)) return;
      peers.delete(payload.from);
      // Drop cursors of clients we can no longer hear from.
      const stale = [...awareness.getStates().keys()].filter(id => id !== doc.clientID);
      removeAwarenessStates(awareness, stale, REMOTE);
      socket.emit("collab:awareness", { chapterId, update: encodeAwarenessUpdate(awareness, [doc.clientID]) });
      publish({});
    };
    const onRole = payload => {
      if (!mine(payload)) return;
      // Became leader before anyone sent us the text: we are alone, seed it.
      if (payload.leader && !binding) seedFromEditor();
      publish({ leader: payload.leader });
    };
    const onEvicted = payload => {
      if (!mine(payload)) return;
      teardown();
      publish({ active: false, leader: false, ready: false, peers: [] });
    };

    const join = async () => {
      try {
        const ack = await socket.timeout(8000).emitWithAck("collab:join", { bookId, chapterId });
        if (disposed) return;
        if (!ack?.ok) { publish({ active: false, leader: true, ready: true }); return; }
        peers.clear();
        for (const peer of ack.peers || []) peers.set(peer.socketId, peer.username);
        publish({ active: true, leader: ack.leader });
        if (ack.seed) {
          seedFromEditor();
        } else if (binding) {
          // Rejoining after a reconnect: share anything typed while offline.
          socket.emit("collab:update", { chapterId, update: Y.encodeStateAsUpdate(doc) });
        } else {
          quill.disable();
          publish({ ready: false });
          syncTimer = setTimeout(() => { if (!binding && !disposed) join(); }, SYNC_WAIT_MS);
        }
      } catch {
        // Server unreachable: keep editing alone; autosave still works.
        publish({ active: false, leader: true, ready: true });
        quill.enable(true);
      }
    };

    socket.on("collab:update", applyRemote);
    socket.on("collab:sync", onSync);
    socket.on("collab:awareness", onRemoteAwareness);
    socket.on("collab:peer-joined", onPeerJoined);
    socket.on("collab:peer-left", onPeerLeft);
    socket.on("collab:role", onRole);
    socket.on("collab:evicted", onEvicted);
    socket.on("connect", join);
    if (socket.connected) join();
    const editorWatch = setInterval(() => {
      const current = quillRef.current?.getEditor?.();
      if (current && current !== quill) setEditorGeneration(value => value + 1);
    }, 500);

    function teardown() {
      if (disposed) return;
      disposed = true;
      clearTimeout(syncTimer);
      clearInterval(editorWatch);
      socket.emit("collab:leave", { chapterId });
      for (const [event, handler] of [["collab:update", applyRemote], ["collab:sync", onSync], ["collab:awareness", onRemoteAwareness], ["collab:peer-joined", onPeerJoined], ["collab:peer-left", onPeerLeft], ["collab:role", onRole], ["collab:evicted", onEvicted], ["connect", join]]) {
        socket.off(event, handler);
      }
      binding?.destroy();
      quill.getModule("cursors")?.clearCursors?.();
      awareness.destroy();
      doc.destroy();
      quill.enable(true);
    }
    sessionRef.current = { socket, chapterId };
    return teardown;
  }, [bookId, chapterId, enabled, quillRef, user?._id, user?.username, editorGeneration]);

  // The leader tells co-writers each time it saves, so their copy of the
  // chapter's version stays current if they take over saving.
  const announceSaved = (savedChapterId, version) => {
    const session = sessionRef.current;
    if (session && session.chapterId === savedChapterId && state.active) session.socket.emit("collab:saved", { chapterId: savedChapterId, version });
  };

  return { ...state, announceSaved };
}
