import { useEffect, useRef, useState } from "react";
import API from "../config/axios";

// Book responses carry only the chapter outline. This loads the text of the
// chapter being read, keeps already-read chapters in memory, and fetches the
// next one in the background so turning the page is instant.
export default function useChapterText(bookId, outline, index) {
  const cacheRef = useRef(new Map()); // chapter id -> content
  const requestsRef = useRef(new Map()); // chapter id -> in-flight promise
  const [state, setState] = useState({ id: null, content: "", loading: false, error: "" });

  useEffect(() => {
    cacheRef.current = new Map();
    requestsRef.current = new Map();
  }, [bookId]);

  useEffect(() => {
    const load = id => {
      if (cacheRef.current.has(id)) return Promise.resolve(cacheRef.current.get(id));
      if (!requestsRef.current.has(id)) {
        const request = API.get(`/books/${bookId}/chapters/${id}`)
          .then(res => {
            cacheRef.current.set(id, res.data.content || "");
            return res.data.content || "";
          })
          .finally(() => requestsRef.current.delete(id));
        requestsRef.current.set(id, request);
      }
      return requestsRef.current.get(id);
    };

    const current = outline?.[index];
    if (!current?._id) {
      setState({ id: null, content: current?.content || "", loading: false, error: "" });
      return undefined;
    }
    let active = true;
    const id = String(current._id);
    if (cacheRef.current.has(id)) setState({ id, content: cacheRef.current.get(id), loading: false, error: "" });
    else setState({ id, content: "", loading: true, error: "" });

    load(id)
      .then(content => active && setState({ id, content, loading: false, error: "" }))
      .catch(error => active && setState({ id, content: "", loading: false, error: error.response?.data?.message || "This chapter could not be loaded." }));

    const next = outline?.[index + 1];
    if (next?._id) load(String(next._id)).catch(() => undefined);
    return () => { active = false; };
  }, [bookId, outline, index]);

  return state;
}
