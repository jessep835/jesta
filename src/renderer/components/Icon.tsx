// Curated icon registry (Lucide). Components refer to icons by kebab-case name so that
// data (search results, workspace icons) can carry an icon name safely.

import {
  House, Globe, Library, Gamepad2, Music, Layers, Download, History, Bookmark, Settings, Settings2, Plus, X, ArrowLeft, ArrowRight, RotateCw, RotateCcw,
  Search, Star, Lock, LockOpen, ShieldAlert, ShieldCheck, Info, EllipsisVertical, Ellipsis, ChevronDown, ChevronRight, ChevronLeft, ChevronUp, Play, Pause,
  SkipForward, SkipBack, Shuffle, Repeat, Repeat1, Volume2, VolumeX, Volume1, Folder, FolderOpen, FolderPlus, FolderDown, File, FileText, FileImage, FileVideo,
  FileAudio, FileArchive, FileCode, FileSpreadsheet, Presentation, AppWindow, PanelLeft, PanelLeftClose, Pin, PinOff, Copy, Trash2, ExternalLink, RefreshCw,
  Pencil, Check, CircleAlert, TriangleAlert, Disc3, ListMusic, Heart, Clock, LayoutGrid, List, SlidersHorizontal, ArrowUpDown, Code, Printer, BookOpen,
  TextSearch, VenetianMask, SunMoon, Sun, Moon, Monitor, SquarePlus, Keyboard, Shield, Gauge, Wrench, Puzzle, Package, Briefcase, GraduationCap, Palette,
  Coffee, Rocket, FlaskConical, Camera, Mic, Bell, MapPin, Zap, Command, CornerDownLeft, ArrowUp, ArrowDown, Minus, Image, Video, Headphones, Cpu, HardDrive,
  Sparkles, Compass, Terminal, Box, Tag, Users, CirclePlay, Clapperboard, Newspaper, ShoppingBag, Plane, Dumbbell, Leaf, Flame, Brush, Radio, Tv, Trophy,
  Swords, Telescope, Atom, Calculator, NotebookPen, PenTool, Film, Link, Eye, EyeOff, Loader, CircleX, CircleCheck, Hourglass, Archive, Inbox, FolderSearch,
  ListPlus, GripVertical, ZoomIn, ZoomOut, Maximize2, BookMarked, Filter, Square, type LucideIcon,
  WifiOff, Cloud, KeyRound, Wand2, Upload, Captions, Maximize, Minimize,
} from 'lucide-react';
import { memo } from 'react';

export const ICONS: Record<string, LucideIcon> = {
  'wifi-off': WifiOff, cloud: Cloud, 'key-round': KeyRound, 'wand-2': Wand2, upload: Upload, captions: Captions, maximize: Maximize, minimize: Minimize,
  house: House, globe: Globe, library: Library, 'gamepad-2': Gamepad2, music: Music, layers: Layers, download: Download, history: History, bookmark: Bookmark,
  settings: Settings, 'settings-2': Settings2, plus: Plus, x: X, 'arrow-left': ArrowLeft, 'arrow-right': ArrowRight, 'rotate-cw': RotateCw, 'rotate-ccw': RotateCcw,
  search: Search, star: Star, lock: Lock, 'lock-open': LockOpen, 'shield-alert': ShieldAlert, 'shield-check': ShieldCheck, info: Info, 'ellipsis-vertical': EllipsisVertical,
  ellipsis: Ellipsis, 'chevron-down': ChevronDown, 'chevron-right': ChevronRight, 'chevron-left': ChevronLeft, 'chevron-up': ChevronUp, play: Play, pause: Pause,
  'skip-forward': SkipForward, 'skip-back': SkipBack, shuffle: Shuffle, repeat: Repeat, 'repeat-1': Repeat1, 'volume-2': Volume2, 'volume-x': VolumeX, 'volume-1': Volume1,
  folder: Folder, 'folder-open': FolderOpen, 'folder-plus': FolderPlus, 'folder-down': FolderDown, file: File, 'file-text': FileText, 'file-image': FileImage,
  'file-video': FileVideo, 'file-audio': FileAudio, 'file-archive': FileArchive, 'file-code': FileCode, 'file-spreadsheet': FileSpreadsheet, presentation: Presentation,
  'app-window': AppWindow, 'panel-left': PanelLeft, 'panel-left-close': PanelLeftClose, pin: Pin, 'pin-off': PinOff, copy: Copy, 'trash-2': Trash2,
  'external-link': ExternalLink, 'refresh-cw': RefreshCw, pencil: Pencil, check: Check, 'circle-alert': CircleAlert, 'triangle-alert': TriangleAlert, 'disc-3': Disc3,
  'list-music': ListMusic, heart: Heart, clock: Clock, 'layout-grid': LayoutGrid, list: List, 'sliders-horizontal': SlidersHorizontal, 'arrow-up-down': ArrowUpDown,
  code: Code, printer: Printer, 'book-open': BookOpen, 'text-search': TextSearch, 'venetian-mask': VenetianMask, 'sun-moon': SunMoon, sun: Sun, moon: Moon,
  monitor: Monitor, 'square-plus': SquarePlus, keyboard: Keyboard, shield: Shield, gauge: Gauge, wrench: Wrench, puzzle: Puzzle, package: Package, briefcase: Briefcase,
  'graduation-cap': GraduationCap, palette: Palette, coffee: Coffee, rocket: Rocket, 'flask-conical': FlaskConical, camera: Camera, mic: Mic, bell: Bell, 'map-pin': MapPin,
  zap: Zap, command: Command, 'corner-down-left': CornerDownLeft, 'arrow-up': ArrowUp, 'arrow-down': ArrowDown, minus: Minus, image: Image, video: Video,
  headphones: Headphones, cpu: Cpu, 'hard-drive': HardDrive, sparkles: Sparkles, compass: Compass, terminal: Terminal, box: Box, tag: Tag, users: Users,
  'circle-play': CirclePlay, clapperboard: Clapperboard, newspaper: Newspaper, 'shopping-bag': ShoppingBag, plane: Plane, dumbbell: Dumbbell, leaf: Leaf, flame: Flame,
  brush: Brush, radio: Radio, tv: Tv, trophy: Trophy, swords: Swords, telescope: Telescope, atom: Atom, calculator: Calculator, 'notebook-pen': NotebookPen,
  'pen-tool': PenTool, film: Film, link: Link, eye: Eye, 'eye-off': EyeOff, loader: Loader, 'circle-x': CircleX, 'circle-check': CircleCheck, hourglass: Hourglass,
  archive: Archive, inbox: Inbox, 'folder-search': FolderSearch, 'list-plus': ListPlus, 'grip-vertical': GripVertical, 'zoom-in': ZoomIn, 'zoom-out': ZoomOut,
  'maximize-2': Maximize2, 'book-marked': BookMarked, filter: Filter, square: Square,
};

/** Icons offered when choosing a workspace symbol. */
export const WORKSPACE_ICONS = [
  'house', 'graduation-cap', 'briefcase', 'palette', 'gamepad-2', 'code', 'flask-conical', 'book-open', 'music', 'camera', 'rocket', 'coffee', 'leaf', 'atom',
  'pen-tool', 'film', 'trophy', 'telescope', 'notebook-pen', 'shopping-bag', 'plane', 'dumbbell', 'users', 'layers',
];

export interface IconProps { name: string; size?: number; strokeWidth?: number; className?: string; style?: React.CSSProperties }

export const Icon = memo(function Icon({ name, size = 16, strokeWidth = 1.75, className, style }: IconProps) {
  const C = ICONS[name] ?? ICONS.square;
  return <C size={size} strokeWidth={strokeWidth} className={className} style={style} aria-hidden />;
});
