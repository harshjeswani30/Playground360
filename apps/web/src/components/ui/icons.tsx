import type { ReactNode } from 'react';

/**
 * Class-name joiner.
 *
 * Deliberately tiny rather than `clsx` + `tailwind-merge`: the design system
 * here uses explicit component classes (`.btn`, `.panel`) instead of long
 * utility strings, so conflict resolution is not needed.
 */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export interface IconProps {
  className?: string;
  size?: number;
}

/**
 * Icon set.
 *
 * Inline SVG paths rather than an icon package: this keeps the bundle small,
 * avoids a dependency that would ship hundreds of unused glyphs, and lets every
 * icon inherit `currentColor` so it works on both paper and dark chrome.
 */
function icon(path: ReactNode, viewBox = '0 0 24 24') {
  return function Icon({ className, size = 16 }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox={viewBox}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        {path}
      </svg>
    );
  };
}

// ---- tools -----------------------------------------------------------------
export const CursorIcon = icon(<path d="m4 3 7 17 2.5-6.5L20 11z" />);
export const HandIcon = icon(
  <>
    <path d="M18 11V6a2 2 0 0 0-4 0v5" />
    <path d="M14 10V4a2 2 0 0 0-4 0v7" />
    <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
    <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2a8 8 0 0 1-8-8v-1a2 2 0 1 1 4 0" />
  </>,
);
export const PenIcon = icon(<path d="M12 19 19 12l-7-7-7 7v7zM5 19h14" />);
export const PencilIcon = icon(
  <>
    <path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
    <path d="m15 5 4 4" />
  </>,
);
export const HighlighterIcon = icon(
  <>
    <path d="m9 11-6 6v3h3l6-6" />
    <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4z" />
  </>,
);
export const EraserIcon = icon(
  <>
    <path d="m7 21-4-4 11-11 8 8-7 7z" />
    <path d="M22 21H7" />
  </>,
);
export const TextIcon = icon(<path d="M4 6h16M9 6v13M15 6v13" />);
export const SquareIcon = icon(<rect x="4" y="4" width="16" height="16" rx="2" />);
export const CircleIcon = icon(<circle cx="12" cy="12" r="8" />);
export const TriangleIcon = icon(<path d="M12 4 21 20H3z" />);
export const StarIcon = icon(
  <path d="m12 3 2.7 5.8 6.3.8-4.6 4.4 1.2 6.2L12 17.3 6.4 20.2l1.2-6.2L3 9.6l6.3-.8z" />,
);
export const LineIcon = icon(<path d="M5 19 19 5" />);
export const ArrowIcon = icon(
  <>
    <path d="M5 19 19 5" />
    <path d="M12 5h7v7" />
  </>,
);
/** Elbow (right-angle) connector arrow. */
export const ElbowArrowIcon = icon(
  <>
    <path d="M5 19v-6a3 3 0 0 1 3-3h9" />
    <path d="m13 6 4 4-4 4" />
  </>,
);
/** Chunky block/filled arrow. */
export const BlockArrowIcon = icon(
  <path d="M3 12 11 4v4h8v8h-8v4z" fill="currentColor" stroke="none" opacity={0.9} />,
);
/** Rhombus / diamond shape. */
export const DiamondIcon = icon(<path d="M12 3.5 20.5 12 12 20.5 3.5 12z" />);
export const FrameIcon = icon(
  <>
    <path d="M4 8h16M4 16h16M8 4v16M16 4v16" />
  </>,
);
export const StickyIcon = icon(<path d="M4 4h11l5 5v11H4zM15 4v5h5" />);
export const TableIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18M9 10v10M15 10v10" />
  </>,
);
export const LaserIcon = icon(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v2M12 19v2M3 12h2M19 12h2" />
  </>,
);

// ---- content ---------------------------------------------------------------
export const ImageIcon = icon(
  <>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="m21 15-5-5L5 21" />
  </>,
);
export const FileIcon = icon(
  <>
    <path d="M14 3v5h5" />
    <path d="M14 3H6v18h12V8z" />
  </>,
);
export const FolderIcon = icon(
  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
);
export const DocumentIcon = icon(
  <>
    <path d="M14 3v5h5M14 3H6v18h12V8z" />
    <path d="M9 13h6M9 17h4" />
  </>,
);
export const SheetIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9h18M3 14.5h18M9 4v16M15 4v16" />
  </>,
);
export const SlidesIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M12 16v4M8 20h8" />
  </>,
);
export const CodeIcon = icon(
  <>
    <path d="m8 8-4 4 4 4M16 8l4 4-4 4" />
  </>,
);
export const EmbedIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9h18" />
    <path d="m10 13 2 2 2-2" />
  </>,
);
export const LinkIcon = icon(
  <>
    <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
    <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </>,
);
/** Film strip: a video asset, the way Canva's Videos panel draws it. */
export const FilmIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
  </>,
);
/** Music note: an audio asset. */
export const MusicIcon = icon(
  <>
    <path d="M9 18V5l11-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="17" cy="16" r="3" />
  </>,
);
/** Sparkle-burst: entrance animation, not AI (SparkleIcon owns that). */
export const AnimationIcon = icon(
  <>
    <path d="M13 3 10.5 9 4.5 11.5 10.5 14 13 20 15.5 14 21.5 11.5 15.5 9z" />
    <path d="M5 4.5 5.8 6.7 8 7.5 5.8 8.3 5 10.5 4.2 8.3 2 7.5 4.2 6.7z" />
  </>,
);

// ---- ui --------------------------------------------------------------------
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const MinusIcon = icon(<path d="M5 12h14" />);
export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);
export const CheckIcon = icon(<path d="m4 12 5 5L20 6" />);
export const ChevronDownIcon = icon(<path d="m6 9 6 6 6-6" />);
export const ChevronRightIcon = icon(<path d="m9 6 6 6-6 6" />);
export const ChevronLeftIcon = icon(<path d="m15 6-6 6 6 6" />);
export const ChevronUpIcon = icon(<path d="m6 15 6-6 6 6" />);
export const SearchIcon = icon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </>,
);
export const SettingsIcon = icon(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
  </>,
);
export const MoreIcon = icon(
  <>
    <circle cx="5" cy="12" r="1.4" fill="currentColor" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    <circle cx="19" cy="12" r="1.4" fill="currentColor" />
  </>,
);
export const TrashIcon = icon(
  <>
    <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" />
  </>,
);
export const LockIcon = icon(
  <>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </>,
);
export const UnlockIcon = icon(
  <>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 7.5-2" />
  </>,
);
export const EyeIcon = icon(
  <>
    <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" />
    <circle cx="12" cy="12" r="2.5" />
  </>,
);
export const EyeOffIcon = icon(
  <>
    <path d="M3 3l18 18" />
    <path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-2.4 3M6.4 8.5A17 17 0 0 0 2 12s3.6 6 10 6a9.7 9.7 0 0 0 3.4-.6" />
  </>,
);
export const UndoIcon = icon(
  <>
    <path d="M4 9h10a5 5 0 0 1 0 10H8" />
    <path d="m4 9 4-4M4 9l4 4" />
  </>,
);
export const RedoIcon = icon(
  <>
    <path d="M20 9H10a5 5 0 0 0 0 10h6" />
    <path d="m20 9-4-4M20 9l-4 4" />
  </>,
);
export const ZoomInIcon = icon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="M11 8v6M8 11h6M20 20l-3.5-3.5" />
  </>,
);
export const ZoomOutIcon = icon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="M8 11h6M20 20l-3.5-3.5" />
  </>,
);
export const FitIcon = icon(
  <>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </>,
);
export const GridIcon = icon(
  <>
    <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
  </>,
);
export const MapIcon = icon(
  <>
    <path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z" />
    <path d="M9 3v15M15 6v15" />
  </>,
);
export const LayersIcon = icon(
  <>
    <path d="m12 3 9 5-9 5-9-5z" />
    <path d="m3 13 9 5 9-5" />
  </>,
);
export const CommandIcon = icon(
  <path d="M7 9a2 2 0 1 1 2-2v10a2 2 0 1 1-2-2h10a2 2 0 1 1-2 2V7a2 2 0 1 1 2 2z" />,
);
export const SparkleIcon = icon(
  <>
    <path d="M12 3v4M12 17v4M5 12H1M23 12h-4" />
    <path d="m12 7 2 3 3 2-3 2-2 3-2-3-3-2 3-2z" />
  </>,
);
export const AlertIcon = icon(
  <>
    <path d="M12 4 2 20h20z" />
    <path d="M12 10v5M12 18h.01" />
  </>,
);
export const BellIcon = icon(
  <>
    <path d="M18 9a6 6 0 1 0-12 0c0 5-2 7-2 7h16s-2-2-2-7" />
    <path d="M10.5 20a1.8 1.8 0 0 0 3 0" />
  </>,
);
export const ClockIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.5 2" />
  </>,
);
export const HistoryIcon = icon(
  <>
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <path d="M3 4v5h5" />
    <path d="M12 8v4l3 2" />
  </>,
);

// ---- people & comms ---------------------------------------------------------
export const UsersIcon = icon(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2 20c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5" />
    <path d="M17 8.5a3 3 0 0 1 0 5M18 20c0-2.4-1-4.2-2.5-5.2" />
  </>,
);
export const UserIcon = icon(
  <>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
  </>,
);
export const MicIcon = icon(
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
  </>,
);
export const MicOffIcon = icon(
  <>
    <path d="M3 3l18 18" />
    <path d="M15 9V6a3 3 0 0 0-5.9-.7M9 9v2a3 3 0 0 0 4.5 2.6" />
    <path d="M5 11a7 7 0 0 0 10.5 6M19 11v.5M12 18v3M8 21h8" />
  </>,
);
export const VideoIcon = icon(
  <>
    <rect x="2" y="6" width="14" height="12" rx="2" />
    <path d="m16 11 6-3v8l-6-3z" />
  </>,
);
export const VideoOffIcon = icon(
  <>
    <path d="M3 3l18 18" />
    <path d="M10 6h4a2 2 0 0 1 2 2v1l6-3v8l-3-1.5" />
    <path d="M2 8v8a2 2 0 0 0 2 2h9" />
  </>,
);
export const ScreenIcon = icon(
  <>
    <rect x="2" y="4" width="20" height="13" rx="2" />
    <path d="M8 21h8M12 17v4" />
  </>,
);
export const ChatIcon = icon(
  <path d="M21 12a8 8 0 0 1-8 8H8l-5 3 1.5-5A8 8 0 0 1 13 4a8 8 0 0 1 8 8z" />,
);
export const CommentIcon = icon(
  <>
    <path d="M21 11a7 7 0 0 1-7 7H9l-5 3 1.4-4.4A7 7 0 0 1 14 4a7 7 0 0 1 7 7z" />
  </>,
);
export const QuestionIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9a2.6 2.6 0 0 1 5 1c0 1.7-2.5 2-2.5 3.5M12 17h.01" />
  </>,
);
export const HandRaiseIcon = icon(
  <>
    <path d="M12 2v9M8 5v6M16 5v6" />
    <path d="M5 11v3a7 7 0 0 0 14 0v-3" />
  </>,
);
export const PresentIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M12 16v5M8 21h8" />
    <path d="m10 8 4 2-4 2z" fill="currentColor" />
  </>,
);
export const CrownIcon = icon(<path d="m3 8 4 3 5-7 5 7 4-3-2 11H5z" />);
export const BroadcastIcon = icon(
  <>
    <circle cx="12" cy="12" r="2" />
    <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 15.5a5 5 0 0 0 0-7M6 6a9 9 0 0 0 0 12M18 18a9 9 0 0 0 0-12" />
  </>,
);
export const PlayIcon = icon(<path d="m7 4 13 8-13 8z" />);
export const StopIcon = icon(<rect x="6" y="6" width="12" height="12" rx="1.5" />);
export const TerminalIcon = icon(
  <>
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <path d="m6 10 2.5 2L6 14M11 14h6" />
  </>,
);
export const AlignLeftIcon = icon(<path d="M4 6h16M4 12h10M4 18h13" />);
export const AlignCenterIcon = icon(<path d="M4 6h16M7 12h10M6 18h12" />);
export const AlignRightIcon = icon(<path d="M4 6h16M10 12h10M7 18h13" />);
export const BoldIcon = icon(<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" />);
export const ItalicIcon = icon(<path d="M14 5h-4M10 19h4M14.5 5 9.5 19" />);
export const UnderlineIcon = icon(<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14" />);
export const StrikethroughIcon = icon(
  <path d="M5 12h14M8 8a3 3 0 0 1 3-3h2a3 3 0 0 1 3 3M8 16a3 3 0 0 0 3 3h2a3 3 0 0 0 3-3" />,
);
export const ListIcon = icon(<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />);
export const ListOrderedIcon = icon(
  <path d="M10 6h10M10 12h10M10 18h10M4 6h1v4M4 10h2M4 14h2v2H4v2h2" />,
);
export const QuoteIcon = icon(
  <path d="M8 7c-2.2 0-4 1.8-4 4s1.8 4 4 4M20 7c-2.2 0-4 1.8-4 4s1.8 4 4 4" />,
);
export const TaskIcon = icon(
  <path d="M4 6h10M4 12h10M4 18h10M17 6l1.2 1.2L20.5 5M17 12l1.2 1.2 2.3-2.2M17 18l1.2 1.2 2.3-2.2" />,
);
export const SendIcon = icon(<path d="m4 12 16-7-5 16-3-6zM4 12l11-1" />);
export const DownloadIcon = icon(
  <>
    <path d="M12 4v11M8 11l4 4 4-4" />
    <path d="M4 19h16" />
  </>,
);
export const UploadIcon = icon(
  <>
    <path d="M12 19V8M8 12l4-4 4 4" />
    <path d="M4 20h16" />
  </>,
);
export const LogoutIcon = icon(
  <>
    <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" />
    <path d="M16 8l4 4-4 4M20 12H9" />
  </>,
);
export const HomeIcon = icon(
  <>
    <path d="m3 11 9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
  </>,
);
export const ShieldIcon = icon(
  <>
    <path d="M12 3 5 6v5c0 5 3 8.5 7 10 4-1.5 7-5 7-10V6z" />
    <path d="m9 12 2 2 4-4" />
  </>,
);
export const OfflineIcon = icon(
  <>
    <path d="M3 3l18 18" />
    <path d="M8.5 16.4a5 5 0 0 1 7 0M5.6 13.5a9 9 0 0 1 3-2M18.4 13.5a9 9 0 0 0-3.4-2.2M2.5 10.5A14 14 0 0 1 7 7.8M21.5 10.5a14 14 0 0 0-9.8-3.7" />
    <path d="M12 20h.01" />
  </>,
);
export const CloudIcon = icon(
  <path d="M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9.5a3.5 3.5 0 0 1-.5 8.5z" />,
);
export const AssignmentIcon = icon(
  <>
    <path d="M9 4h6v3H9z" />
    <path d="M9 5H6v16h12V5h-3" />
    <path d="m9 13 2 2 4-4" />
  </>,
);
export const LogoMark = icon(
  <>
    <rect x="3" y="3" width="18" height="18" rx="4.5" />
    <path d="M7.5 15.5c1.5-5 4-7.5 9-7.5" />
    <circle cx="9" cy="9" r="1.2" fill="currentColor" stroke="none" />
  </>,
);

// ---- edit & arrange --------------------------------------------------------

export const CopyIcon = icon(
  <>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 0 1 2-2h9" />
  </>,
);

export const CutIcon = icon(
  <>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <path d="M8 7.5 20 18M8 16.5 20 6" />
  </>,
);

export const ClipboardIcon = icon(
  <>
    <path d="M9 4h6v3H9z" />
    <path d="M15 5h2a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2" />
  </>,
);

export const DuplicateIcon = icon(
  <>
    <rect x="4" y="4" width="11" height="11" rx="2" />
    <path d="M9 20h9a2 2 0 0 0 2-2V9" />
  </>,
);

export const BringForwardIcon = icon(
  <>
    <path d="M12 3v10M8.5 6.5 12 3l3.5 3.5" />
    <rect x="4" y="15" width="16" height="6" rx="1.5" />
  </>,
);

export const SendBackwardIcon = icon(
  <>
    <path d="M12 21V11M8.5 17.5 12 21l3.5-3.5" />
    <rect x="4" y="3" width="16" height="6" rx="1.5" />
  </>,
);

export const GroupIcon = icon(
  <>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </>,
);

export const UngroupIcon = icon(
  <>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="10" y="12" width="7" height="7" rx="1.5" />
    <path d="M17.5 3.5h3v3M20.5 10.5v3M6.5 14v3M3.5 17.5v3h3" />
  </>,
);

export const ExternalLinkIcon = icon(
  <>
    <path d="M14 4h6v6" />
    <path d="M20 4 11 13" />
    <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </>,
);

export const RefreshIcon = icon(
  <>
    <path d="M20 11a8 8 0 0 0-13.7-5.3L3 9" />
    <path d="M3 4v5h5" />
    <path d="M4 13a8 8 0 0 0 13.7 5.3L21 15" />
    <path d="M21 20v-5h-5" />
  </>,
);

export const TemplateIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9h18M9 9v11" />
  </>,
);
