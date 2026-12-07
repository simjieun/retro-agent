export const AREAS = ['Family','Figurehead','Fitness','Friends','Fun','Work'] as const;
export type Area = typeof AREAS[number];
export type PeriodKind = 'week'|'month'|'quarter'|'year'|'birthday'|'life';
export interface Period { kind: PeriodKind; start: string; end: string; label: string; key: string } // 날짜는 YYYY-MM-DD
export type WeeklyDraft = { kind: 'weekly'; done: Partial<Record<Area, string[]>>; joy: string; regret: string; nextFocus: string };
export type DocumentDraft = { kind: 'document'; markdown: string; areas: Area[] };
export type FortyDraft = { kind: 'forty'; sections: { heading: string; body: string }[] };
export type Draft = WeeklyDraft | DocumentDraft | FortyDraft;
export type DraftTool = Draft['kind'];
export interface Source { path: string; content: string }
export interface RetroContext { period: Period; draftTool: DraftTool; sources: Source[]; previousPromise?: string; targetPath: string; emptySections?: string[]; areaMap: Record<string, Area[]>; /** 생년월일 YYYY-MM-DD (RETRO_BIRTHDAY) */ birthday?: string }
export interface Session { id: string; periodKey: string; period: Period; agentSessionId?: string; status: 'asking'|'drafted'|'saved'; questionsAsked: number; lastQuestions?: string[]; draft?: Draft; createdAt: string; updatedAt: string }
export interface Reply { sessionId: string; state: 'asking'|'drafted'|'saved'|'conflict'; display: string }
