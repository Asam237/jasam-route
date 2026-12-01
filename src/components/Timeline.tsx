import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cx } from "./ui";

export interface Step {
  label: string;
  detail?: ReactNode;
  done: boolean;
  current?: boolean;
}

export function Timeline({ steps }: { steps: Step[] }) {
  return (
    <ol className="relative space-y-0">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        return (
          <li key={s.label} className="relative flex gap-4 pb-6 last:pb-0">
            {!last && (
              <span
                className={cx("absolute left-[15px] top-8 h-[calc(100%-24px)] w-0.5 transition-colors duration-500", s.done ? "bg-brand-500" : "bg-ink-200")}
                aria-hidden
              />
            )}
            <span
              className={cx(
                "relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 transition-all duration-500",
                s.done ? "border-brand-500 bg-brand-500 text-white" : s.current ? "border-brand-500 bg-white" : "border-ink-200 bg-white",
              )}
            >
              {s.done ? (
                <Check className="h-4 w-4 animate-scale-in" strokeWidth={3} />
              ) : s.current ? (
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-brand-500" />
              ) : null}
            </span>
            <div className="pt-1">
              <p className={cx("font-semibold", s.done || s.current ? "text-ink-900" : "text-ink-400")}>{s.label}</p>
              {s.detail && <div className="mt-0.5 text-sm text-ink-500">{s.detail}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
