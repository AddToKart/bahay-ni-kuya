// Harness identity. The house is OpenCode-exclusive; the field stays for wire compat.

export const HARNESSES = ["opencode"] as const;
export type Harness = (typeof HARNESSES)[number];
