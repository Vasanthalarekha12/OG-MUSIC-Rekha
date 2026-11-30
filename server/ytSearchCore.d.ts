export interface KeylessVideo {
  id: string;
  title: string;
  channel: string;
  duration: number;
}
export function searchYouTubeKeyless(query: string, limit?: number): Promise<KeylessVideo[]>;
export function handleYtSearch(
  rawQuery: string | null,
  rawLimit: string | null
): Promise<{ status: number; body: { items?: KeylessVideo[]; error?: string } }>;
