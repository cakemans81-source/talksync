import React from 'react';

export function LandingIcon({
  name,
  className = 'w-6 h-6',
}: {
  name: string;
  className?: string;
}) {
  const baseProps: React.SVGProps<SVGSVGElement> = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className,
    'aria-hidden': true,
  };

  switch (name) {
    case 'translate':
      return (
        <svg {...baseProps}>
          <path d="M4 5h7" />
          <path d="M7.5 3v2" />
          <path d="M5 8.5c1.5 2.5 3.8 4.2 6.5 5.2" />
          <path d="M9.5 5c-.7 3.2-2.6 5.9-5.5 7.8" />
          <path d="M13 19l3.5-9L20 19" />
          <path d="M14.2 16.2h4.6" />
        </svg>
      );
    case 'public':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8" />
          <path d="M3.6 15h16.8" />
          <path d="M12 3a13.5 13.5 0 0 1 0 18" />
          <path d="M12 3a13.5 13.5 0 0 0 0 18" />
        </svg>
      );
    case 'settings_voice':
      return (
        <svg {...baseProps}>
          <rect x="9" y="3" width="6" height="10" rx="3" />
          <path d="M5 10a7 7 0 0 0 14 0" />
          <path d="M12 17v3" />
          <path d="M8.5 20h7" />
          <path d="M3.5 7.5v2" />
          <path d="M20.5 7.5v2" />
        </svg>
      );
    case 'verified_user':
      return (
        <svg {...baseProps}>
          <path d="M12 3l7 3v5c0 4.5-3 8.4-7 9.8C8 19.4 5 15.5 5 11V6l7-3Z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      );
    case 'mic_none':
      return (
        <svg {...baseProps}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0" />
          <path d="M12 18v3" />
          <path d="M8.5 21h7" />
        </svg>
      );
    case 'auto_awesome':
      return (
        <svg {...baseProps}>
          <path d="M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3Z" />
          <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" />
        </svg>
      );
    case 'volume_up':
      return (
        <svg {...baseProps}>
          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 6a8.5 8.5 0 0 1 0 12" />
        </svg>
      );
    case 'redeem':
      return (
        <svg {...baseProps}>
          <rect x="3" y="8" width="18" height="4" rx="1" />
          <path d="M5 12h14v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8Z" />
          <path d="M12 8v13" />
          <path d="M12 8H8.5a2.2 2.2 0 1 1 0-4.4C10.5 3.6 12 8 12 8Z" />
          <path d="M12 8h3.5a2.2 2.2 0 1 0 0-4.4C13.5 3.6 12 8 12 8Z" />
        </svg>
      );
    case 'schedule':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.5 2" />
        </svg>
      );
    case 'key':
      return (
        <svg {...baseProps}>
          <circle cx="7.5" cy="14.5" r="4" />
          <path d="M10.5 11.5 19 3" />
          <path d="M16 6l2.5 2.5" />
          <path d="M13.5 8.5 16 11" />
        </svg>
      );
    case 'security':
      return (
        <svg {...baseProps}>
          <path d="M12 3l7 3v5c0 4.5-3 8.4-7 9.8C8 19.4 5 15.5 5 11V6l7-3Z" />
          <path d="M12 8v8" />
          <path d="M8.5 11.5h7" />
        </svg>
      );
    case 'noise_aware':
      return (
        <svg {...baseProps}>
          <path d="M4 12v0" />
          <path d="M7.5 8v8" />
          <path d="M11 5v14" />
          <path d="M14.5 9v6" />
          <path d="M18 6.5v11" />
          <path d="M21 11v2" />
        </svg>
      );
    default:
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l2.5 2.5" />
        </svg>
      );
  }
}
