import type { Inspection, TraceEvent } from '@winrisef/codex-session/audit'

export type TraceTask = { file: File; event: TraceEvent } | { file: File; query: string }
export type TraceReply = { lines: number[]; query: string } | { inspection: Inspection } | { error: string; query?: string }
