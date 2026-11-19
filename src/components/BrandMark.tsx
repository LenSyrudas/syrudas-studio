/**
 * Syrudas brand mark: a bold rounded "S" whose top terminal radiates two
 * broadcast arcs — the streaming signal. Shares geometry with the app icon
 * (build/icon.png); render with `currentColor` so it works on the lime
 * header tile and anywhere else.
 */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" aria-hidden="true">
      <path
        d="M 338 148 C 300 102 178 128 192 216 C 204 282 338 272 342 348 C 346 428 172 420 176 336"
        stroke="currentColor" strokeWidth={52} strokeLinecap="round"
      />
      <path
        d="M 371.3 100.5 A 58 58 0 0 1 371.3 195.5"
        stroke="currentColor" strokeWidth={26} strokeLinecap="round"
      />
      <path
        d="M 396.5 64.4 A 102 102 0 0 1 396.5 231.6"
        stroke="currentColor" strokeWidth={26} strokeLinecap="round"
      />
    </svg>
  )
}
