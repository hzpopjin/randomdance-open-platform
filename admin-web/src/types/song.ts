export type Style = 'kpop' | 'home' | 'other';
export type Category = Style | 'unclassified';
export interface Clip {
  key: string;
  name: string;
  caption: string;
  preview: boolean;
  retired?: boolean;
}
export interface Track {
  id: number;
  version: number;
  title: string;
  artist: string;
  topic: string;
  styles: Style[];
  clips: Clip[];
}

export interface TermGroup { version: number; aliases: string[] }

export interface ManagedTrack extends Track {
  archived: boolean;
  aliases: string[];
  artistGroup: TermGroup;
  topicGroup: TermGroup | null;
}

export interface TrackDraft {
  title: string;
  artist: string;
  topic?: string;
  styles: Style[];
  aliases?: string[];
  extras?: { key?: string; name: string; caption?: string; retired?: boolean }[];
}

export interface CatalogQuery {
  q?: string;
  page: number;
  page_size: number;
  order?: 'recent' | 'artist' | 'title' | 'style';
  artist?: string;
  style?: Category;
  view?: 'active' | 'archive';
}

export interface SheetRow { track: TrackDraft; full: string; hook: string }
export interface ImportResult { added: number; tracks: { id: number; version: number }[] }
export interface ImportPreview {
  stamp: string;
  preview: { title: string; artist: string; duplicate: boolean }[];
}
