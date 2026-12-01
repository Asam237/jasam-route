export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="16" fill="#0b1220" />
      <path d="M32 11 50 18v13c0 11.5-7.6 19.6-18 23-10.4-3.4-18-11.5-18-23V18l18-7Z" fill="#10b981" />
      <path d="m24.5 32.5 5.5 5.5 10-11" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="text-[17px] font-extrabold tracking-tight text-ink-900">
        JASAM<span className="text-brand-600">·</span>ROUTE
      </span>
    </span>
  );
}
