interface LogoProps {
  className?: string;
  /** Door/lens dot color. Defaults to the lamp amber from the brand palette. */
  dot?: string;
}

/** House mark: body follows currentColor, door is cut out, round "lens" doubles as a door knob. */
export function Logo({ className = 'w-6 h-6', dot = 'var(--color-lamp)' }: LogoProps) {
  return (
    <svg viewBox="96 104 320 304" className={className} role="img" aria-label="Omah" fill="none">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M256 112 L408 232 V370 C408 386 395 399 379 399 H133 C117 399 104 386 104 370 V232 Z
           M214 399 V318 C214 295 233 278 256 278 C279 278 298 295 298 318 V399 Z"
      />
      <circle cx="276" cy="341" r="13" fill={dot} />
    </svg>
  );
}
