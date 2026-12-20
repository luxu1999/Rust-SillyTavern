import {
  SlidersHorizontal,
  Plug,
  Type,
  BookOpen,
  Settings,
  Image,
  Blocks,
  ContactRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { DrawerId } from '@/i18n/messages';

export interface TopBarDrawerMeta {
  id: DrawerId;
  /** Exact SillyTavern DOM ID preserved for ST-Compat & user Custom CSS */
  domId: string;
  icon: LucideIcon;
  pinnableSide?: 'left' | 'right';
}

/**
 * Exact 9-icon left-to-right order matching SillyTavern v1.19.1 `#top-settings-holder`.
 */
export const TOP_BAR_DRAWERS: readonly TopBarDrawerMeta[] = [
  { id: 'ai-config', domId: 'ai-config-button', icon: SlidersHorizontal, pinnableSide: 'left' },
  { id: 'api-connections', domId: 'sys-settings-button', icon: Plug },
  { id: 'formatting', domId: 'advanced-formatting-button', icon: Type },
  { id: 'world-info', domId: 'WI-SP-button', icon: BookOpen, pinnableSide: 'left' },
  { id: 'user-settings', domId: 'user-settings-button', icon: Settings },
  { id: 'backgrounds', domId: 'backgrounds-button', icon: Image },
  { id: 'extensions', domId: 'extensions-settings-button', icon: Blocks },
  { id: 'personas', domId: 'persona-management-button', icon: ContactRound },
  { id: 'characters', domId: 'rightNavHolder', icon: Users, pinnableSide: 'right' },
] as const;
