import { cva } from "class-variance-authority";

/** The trigger of a filter popover: a small pill, highlighted while its filter is active. */
export const filterPill = cva(
  "flex h-7 max-w-full items-center gap-1.5 rounded-full border px-2.5 text-xs outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
  { variants: { active: { true: "border-brand/50 bg-brand/10 text-brand", false: "" } } },
);
