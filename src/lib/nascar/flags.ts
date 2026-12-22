/** Flag codes used by the live feed. Kept apart from the feed client so browser code can import them. */
export const FLAG = { green: 1, caution: 2, red: 3, checkered: 4, warmup: 8, inactive: 9 } as const;

export const FLAG_LABEL: Record<number, string> = { 1: "Green flag", 2: "Caution", 3: "Red flag", 4: "Checkered flag", 8: "Pace laps", 9: "Waiting" };
