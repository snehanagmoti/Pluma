import { useEffect, useState } from "react";

const KEY = "pluma:writingGoal";
const today = () => new Date().toISOString().slice(0, 10);
const read = () => {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
};

// Daily word-count goal for this device: words written today are counted
// from the manuscript's total at the first edit of the day, so deleting and
// rewriting never inflates the number.
export default function useWritingGoal(bookId, totalWords, ready) {
  const [state, setState] = useState(read);
  const goal = state.goal || 500;
  const day = state.days?.[today()] || {};
  const baseline = day[bookId];

  useEffect(() => {
    if (!ready || !bookId || baseline !== undefined) return;
    setState(current => {
      const next = { goal: current.goal || 500, days: { [today()]: { ...(current.days?.[today()] || {}), [bookId]: totalWords } } };
      localStorage.setItem(KEY, JSON.stringify(next)); // only today's baselines are kept
      return next;
    });
  }, [ready, bookId, baseline, totalWords]);

  const setGoal = value => setState(current => {
    const next = { ...current, goal: Math.min(20000, Math.max(50, Number(value) || 500)) };
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  });

  const written = baseline === undefined ? 0 : Math.max(0, totalWords - baseline);
  return { goal, written, progress: Math.min(1, written / goal), setGoal };
}
