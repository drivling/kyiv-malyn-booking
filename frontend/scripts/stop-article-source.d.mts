export type StopArticleSource = {
  name: string;
  place?: string;
  lead?: string;
  routeIds: string[];
  coords: [number, number] | null;
};

export function readStringField(text: string, field: string): string | null;
export function parseStopArticleSource(text: string, id: string): StopArticleSource | null;
