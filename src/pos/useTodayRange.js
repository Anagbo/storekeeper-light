import { useEffect, useMemo, useState } from "react";
import { localDateString } from "../utils/installments.js";
import { getMoneyPeriodRange } from "./money.js";

// Milliseconds from `now` to the next local midnight.
export function msUntilLocalMidnight(now = new Date()) {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next.getTime() - now.getTime();
}

// Today’s range for Home and 24 (money_rules: today is the local day). It is fixed when the screen
// opens and moves to the new day when the local date changes while the screen stays open: on a timer
// at midnight, and when the app becomes visible again (a sleeping phone may have missed the timer).
// Only the range changes; the screen is not reloaded, so nothing typed is lost.
export function useTodayRange() {
  const [dayKey, setDayKey] = useState(() => localDateString(new Date()));
  useEffect(() => {
    let timer = null;
    const refresh = () => {
      const key = localDateString(new Date());
      setDayKey((current) => (current === key ? current : key));
    };
    const arm = () => {
      clearTimeout(timer);
      // A little past midnight, so the clock has certainly crossed it.
      timer = setTimeout(() => { refresh(); arm(); }, msUntilLocalMidnight() + 50);
    };
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      refresh();
      arm();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    arm();
    return () => {
      clearTimeout(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the range is rebuilt only when the day changes
  return useMemo(() => getMoneyPeriodRange("day"), [dayKey]);
}
