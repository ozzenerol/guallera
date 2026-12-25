export function GualleraLogo({ size = 20 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect x="24" y="24" width="464" height="464" rx="112" fill="#161616" stroke="#363636" strokeWidth="12" />
      <rect x="46" y="46" width="420" height="420" rx="92" fill="#121212" stroke="#242424" strokeWidth="4" />
      <path
        d="M 358 176 L 314 132 L 198 132 L 132 198 L 132 314 L 198 380 L 320 380 L 380 320 L 380 242 L 266 242 L 266 286 L 332 286 L 332 304 L 302 334 L 216 334 L 178 296 L 178 216 L 216 178 L 298 178 L 326 206 Z"
        fill="#FFC799"
      />
      <path
        d="M 198 132 L 314 132 L 358 176 L 326 206 L 298 178 L 216 178 L 178 216 L 132 198 Z"
        fill="#FFE2C8"
      />
      <rect x="214" y="242" width="32" height="44" rx="6" fill="#99FFE4" />
    </svg>
  )
}
