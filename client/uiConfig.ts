/** Client-side mirror of public /config (types + fetch). */

import { BRAND } from '../src/brand';

export type UiTheme = 'default' | 'lounge' | 'bloomroom';

export type SiteId = 'lounge' | 'friendplay';

export interface SiteFeatures {
  vrchatMint: boolean;
  listen: boolean;
  playTogether: boolean;
  discordEmbed: boolean;
  mediaRequests: boolean;
}

export interface StreamDurationOption {
  id: string;
  label: string;
  hours: number;
  extended: boolean;
}

export interface UiConfig {
  siteId: SiteId;
  communityName: string;
  productName: string;
  tagline: string;
  intro: string;
  playTogetherLabel: string;
  publicOrigin: string;
  features: SiteFeatures;
  theme: UiTheme;
  discord: {
    guildId: string;
    channelId: string;
  } | null;
  movieRequestsEnabled: boolean;
  discordActivityEnabled: boolean;
  albumRequestsEnabled: boolean;
  youtubePasteEnabled: boolean;
  youtubeAcquireEnabled: boolean;
  visualsEnabled: boolean;
  djAnalyzerEnabled: boolean;
  streamUrlDurations: StreamDurationOption[];
  streamUrlDefaultHours: number;
  streamUrlExtendedRoleGated: boolean;
  ociHlsFanoutEnabled: boolean;
  ociHlsMaxSeconds: number;
}

const DEFAULT_FEATURES: SiteFeatures = {
  vrchatMint: true,
  listen: true,
  playTogether: true,
  discordEmbed: true,
  mediaRequests: true,
};

export const DEFAULT_UI_CONFIG: UiConfig = {
  siteId: 'lounge',
  communityName: '',
  productName: BRAND.name,
  tagline: BRAND.tagline,
  intro: 'Pick a library, make a link, paste it into VRChat.',
  playTogetherLabel: 'Watch Together',
  publicOrigin: 'https://vrchat.introvrtlounge.com',
  features: DEFAULT_FEATURES,
  theme: 'bloomroom',
  discord: null,
  movieRequestsEnabled: false,
  discordActivityEnabled: false,
  albumRequestsEnabled: false,
  youtubePasteEnabled: true,
  youtubeAcquireEnabled: false,
  visualsEnabled: true,
  djAnalyzerEnabled: true,
  streamUrlDurations: [{ id: '24h', label: '24 hours', hours: 24, extended: false }],
  streamUrlDefaultHours: 24,
  streamUrlExtendedRoleGated: false,
  ociHlsFanoutEnabled: false,
  ociHlsMaxSeconds: 0,
};

export function discordChannelUrl(guildId: string, channelId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}`;
}

export function widgetbotEmbedUrl(guildId: string, channelId: string): string {
  return `https://e.widgetbot.io/channels/${guildId}/${channelId}`;
}

function parseFeatures(raw: unknown): SiteFeatures {
  const f = raw && typeof raw === 'object' ? (raw as Partial<SiteFeatures>) : {};
  return {
    vrchatMint: f.vrchatMint !== false,
    listen: f.listen !== false,
    playTogether: f.playTogether !== false,
    discordEmbed: f.discordEmbed !== false,
    mediaRequests: f.mediaRequests !== false,
  };
}

export async function fetchUiConfig(): Promise<UiConfig> {
  try {
    const res = await fetch('/config');
    if (!res.ok) return DEFAULT_UI_CONFIG;
    const data = (await res.json()) as Partial<UiConfig>;
    const theme: UiTheme =
      data.theme === 'lounge' || data.theme === 'default' ? data.theme : 'bloomroom';
    const guildId = data.discord?.guildId?.trim() || '';
    const channelId = data.discord?.channelId?.trim() || '';
    const discord = guildId && channelId ? { guildId, channelId } : null;
    const streamUrlDurations = Array.isArray(data.streamUrlDurations)
      ? data.streamUrlDurations.filter(
          (d): d is StreamDurationOption =>
            !!d &&
            typeof d.id === 'string' &&
            typeof d.label === 'string' &&
            typeof d.hours === 'number',
        )
      : DEFAULT_UI_CONFIG.streamUrlDurations;
    const streamUrlDefaultHours =
      typeof data.streamUrlDefaultHours === 'number'
        ? data.streamUrlDefaultHours
        : DEFAULT_UI_CONFIG.streamUrlDefaultHours;
    const ociHlsMaxSeconds =
      typeof data.ociHlsMaxSeconds === 'number'
        ? data.ociHlsMaxSeconds
        : DEFAULT_UI_CONFIG.ociHlsMaxSeconds;
    const siteId: SiteId = data.siteId === 'friendplay' ? 'friendplay' : 'lounge';
    return {
      siteId,
      communityName:
        typeof data.communityName === 'string' ? data.communityName.trim() : '',
      productName:
        typeof data.productName === 'string' && data.productName.trim()
          ? data.productName
          : DEFAULT_UI_CONFIG.productName,
      tagline:
        typeof data.tagline === 'string' && data.tagline.trim()
          ? data.tagline
          : DEFAULT_UI_CONFIG.tagline,
      intro:
        typeof data.intro === 'string' && data.intro.trim()
          ? data.intro
          : DEFAULT_UI_CONFIG.intro,
      playTogetherLabel:
        typeof data.playTogetherLabel === 'string' && data.playTogetherLabel.trim()
          ? data.playTogetherLabel
          : DEFAULT_UI_CONFIG.playTogetherLabel,
      publicOrigin:
        typeof data.publicOrigin === 'string' && data.publicOrigin.trim()
          ? data.publicOrigin.replace(/\/+$/, '')
          : DEFAULT_UI_CONFIG.publicOrigin,
      features: parseFeatures(data.features),
      theme,
      discord,
      movieRequestsEnabled: Boolean(data.movieRequestsEnabled),
      discordActivityEnabled: Boolean(data.discordActivityEnabled),
      albumRequestsEnabled: Boolean(data.albumRequestsEnabled),
      youtubePasteEnabled: data.youtubePasteEnabled !== false,
      youtubeAcquireEnabled: Boolean(data.youtubeAcquireEnabled),
      visualsEnabled: data.visualsEnabled !== false,
      djAnalyzerEnabled: data.djAnalyzerEnabled !== false,
      streamUrlDurations:
        streamUrlDurations.length > 0
          ? streamUrlDurations
          : DEFAULT_UI_CONFIG.streamUrlDurations,
      streamUrlDefaultHours,
      streamUrlExtendedRoleGated: Boolean(data.streamUrlExtendedRoleGated),
      ociHlsFanoutEnabled: Boolean(data.ociHlsFanoutEnabled),
      ociHlsMaxSeconds,
    };
  } catch {
    return DEFAULT_UI_CONFIG;
  }
}

export function applyUiTheme(theme: UiTheme): void {
  const root = document.documentElement;
  root.classList.add('dark');
  root.classList.toggle('theme-lounge', theme === 'lounge');
  root.classList.toggle('theme-bloomroom', theme === 'bloomroom');
  root.dataset.theme = theme;
}
