import type { ReactNode } from "react";

type Tone = "neutral" | "warning" | "error";

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "border-slate-200 bg-slate-50 text-slate-800",
  warning: "border-amber-300 bg-amber-50 text-amber-900",
  error: "border-red-300 bg-red-50 text-red-800",
};

interface NoticeProps {
  tone: Tone;
  heading?: string;
  children: ReactNode;
}

export function Notice({ tone, heading, children }: NoticeProps) {
  return (
    <div className={`rounded-md border p-3 text-sm ${TONE_CLASSES[tone]}`}>
      {heading && <h3 className="mb-1 font-semibold">{heading}</h3>}
      {children}
    </div>
  );
}
