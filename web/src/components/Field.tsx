import type { ReactNode } from "react";

export const INPUT_CLASS =
  "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:bg-slate-100";

interface FieldProps {
  id: string; // must match the id of the input passed as children
  label: string;
  error?: string | null;
  hint?: ReactNode;
  children: ReactNode;
}

export function Field({ id, label, error, hint, children }: FieldProps) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>
      {children}
      <div className="mt-1 flex justify-between gap-2 text-xs">
        <p className="text-red-700">{error}</p>
        {hint && <p className="shrink-0 text-slate-500">{hint}</p>}
      </div>
    </div>
  );
}
