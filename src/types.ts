export interface SavedArticle {
  id: string;
  title: string;
  source: string;
  url: string;
  content: string;
  summary: string;
  voice: string;
  persona: string;
  length: string;
  focusAngle: string;
  audioBase64?: string; // Stored safely inside browser IndexedDB
  addedAt: string;
  estimatedDuration?: number; // In seconds
}

export type PersonaType = "anchor" | "podcaster" | "analyst" | "companion";
export type LengthType = "quick" | "standard" | "detailed";
export type FocusAngleType = "factual" | "implications" | "layman";

export interface CommuteSettings {
  defaultVoice: string;
  defaultPersona: PersonaType;
  defaultLength: LengthType;
  defaultFocus: FocusAngleType;
}

export interface PlaybackState {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackSpeed: number;
  currentArticleId: string | null;
  volume: number; // 0 to 1
}
