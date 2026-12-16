import { useId } from "react";

export function Logo({ size = 28 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={"bg" + id} x1="6" y1="4" x2="58" y2="62" gradientUnits="userSpaceOnUse">
          <stop stopColor="#12244a" />
          <stop offset="0.55" stopColor="#11305f" />
          <stop offset="1" stopColor="#0b2b46" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill={"url(#bg" + id + ")"} stroke="rgba(125,211,252,0.35)" strokeWidth="1.6" />
      <path d="M18.5 21.5 L30.5 32 L18.5 42.5" stroke="#7dd3fc" strokeWidth="6.4" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="35" y="39" width="17" height="6" rx="3" fill="#f8fafc" />
      <circle cx="49.5" cy="15.5" r="3.6" fill="#34d399" />
    </svg>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={"brand" + (compact ? " brand-compact" : "")}>
      <Logo size={30} />
      {!compact && (
        <div className="brand-text">
          <span className="brand-name">RustShell</span>
          <span className="brand-tag">SSH &amp; Terminal</span>
        </div>
      )}
    </div>
  );
}
