"use client";

import { useEffect, useState } from "react";
import styles from "./workspace.module.css";

export function useGenerationClock({
  running,
  paused,
  startedAt,
  value,
}: {
  running: boolean;
  paused: boolean;
  startedAt?: number;
  value?: number;
}) {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running || paused) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, paused]);
  return {
    now,
    seconds: Math.max(
      0,
      Math.floor(value ?? (now - (startedAt ?? mountedAt)) / 1000),
    ),
  };
}

export function ElapsedTime({ seconds }: { seconds: number }) {
  return (
    <span className={styles.elapsed} aria-label={`${seconds} seconds elapsed`}>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
