import { cn } from "@/lib/utils";

/** Latar ilustrasi perkotaan (gedung, rumput, jalan beraspal) bergaya halaman Timeline publik. */
export default function CityscapeBackdrop({
  className,
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 1440 420"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[360px] w-full select-none sm:h-[420px] lg:h-[460px]",
        className,
      )}
    >
      {/* Siluet Gedung Latar Halus */}
      <g fill="#E5EFFB" opacity="0.7">
        <rect x="0" y="95" width="76" height="175" rx="4" />
        <rect x="64" y="65" width="90" height="205" rx="4" />
        <rect x="145" y="125" width="65" height="145" rx="4" />
        <rect x="1210" y="110" width="80" height="160" rx="4" />
        <rect x="1282" y="75" width="95" height="195" rx="4" />
        <rect x="1365" y="135" width="75" height="135" rx="4" />
      </g>
      <g fill="#F4E2D8" opacity="0.55">
        <rect x="38" y="135" width="74" height="135" rx="4" />
        <rect x="1140" y="145" width="84" height="125" rx="4" />
      </g>

      {/* Semak & Rumput Tepi Jalan Atas */}
      <path
        d="M0,255 Q45,232 95,248 Q145,228 210,248 Q260,238 310,255 L1440,255 L1440,285 L0,285 Z"
        fill="#9FD13B"
      />
      <rect x="0" y="266" width="1440" height="18" fill="#8CC42B" />

      {/* Jalan Raya Abu-Abu dengan Marka Putih */}
      <rect x="0" y="280" width="1440" height="140" fill="#8C9094" />
      <g fill="#FFFFFF" opacity="0.9">
        <ellipse cx="30" cy="346" rx="34" ry="8" />
        <ellipse cx="215" cy="346" rx="34" ry="8" />
        <ellipse cx="400" cy="346" rx="34" ry="8" />
        <ellipse cx="585" cy="346" rx="34" ry="8" />
        <ellipse cx="770" cy="346" rx="34" ry="8" />
        <ellipse cx="955" cy="346" rx="34" ry="8" />
        <ellipse cx="1140" cy="346" rx="34" ry="8" />
        <ellipse cx="1325" cy="346" rx="34" ry="8" />
      </g>

      {/* Aksen Rumput Bawah */}
      <path
        d="M0,420 L0,396 Q35,382 65,402 Q95,388 130,408 L180,420 Z
               M340,420 L375,392 Q410,384 440,406 L485,420 Z
               M620,420 Q655,394 695,404 Q740,382 780,406 L825,420 Z
               M950,420 L985,394 Q1025,380 1065,402 Q1105,390 1135,420 Z
               M1275,420 Q1315,386 1355,404 Q1395,388 1440,408 L1440,420 Z"
        fill="#9FD13B"
      />
    </svg>
  );
}
