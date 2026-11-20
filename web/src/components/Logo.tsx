/** The stash mark: a rounded tile with an "s". Also public/favicon.svg. */
export default function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="logo-mark">
      <rect x="2" y="2" width="36" height="36" rx="10" fill="#4f46e5" />
      <path
        d="M26 14.5c-1.2-1.6-3.3-2.5-5.8-2.5-3.4 0-5.7 1.8-5.7 4.4 0 5.6 11.8 3.3 11.8 8.6 0 2.6-2.5 4.5-6.1 4.5-2.7 0-5-1-6.2-2.8"
        fill="none"
        stroke="#fff"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
