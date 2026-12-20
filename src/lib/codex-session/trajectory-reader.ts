import type { Inspection, SourceRef, TraceEvent } from '@winrisef/codex-session/audit'

export type TraceTask = { file: File; event: TraceEvent } | { file: File; query: string } | { file: File; original: File; commands: SourceRef[] }
export type TraceReply = { lines: number[]; query: string } | { inspection: Inspection } | { commands: Blob } | { error: string; query?: string }
