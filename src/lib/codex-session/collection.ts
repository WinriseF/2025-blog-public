import type { createTimeline } from '@winrisef/codex-session'
import { coverageKeys, tokenEvidence, UNKNOWN_PROJECT } from '@winrisef/codex-session/analytics'
import type { CachedSession, SessionBatchSource, SessionSummary } from './types'

export type Timeline = Awaited<ReturnType<typeof createTimeline>>
export { localDateKey, type CollectionView } from '@winrisef/codex-session/analytics'

export function projectLabel(key: string) {
	if (key === UNKNOWN_PROJECT) return '未知项目'
	return key.split('/').filter(Boolean).at(-1) ?? key
}

// Within one selection the relative key identifies the file. A new selection
// must also pass the content fingerprint check before statistics are reused.
export function sameVersion(previous: Pick<File, 'name' | 'size' | 'lastModified'> | undefined, file: File) {
	return previous?.name === file.name && previous.size === file.size && previous.lastModified === file.lastModified
}

export function unchangedSelection(known: Map<string, SessionSummary>, sources: SessionBatchSource[]) {
	return known.size === sources.length && sources.every(({ key, file }) => sameVersion(known.get(key)?.source, file))
}

function strings(value: unknown) {
	return Array.isArray(value) && value.every(item => typeof item === 'string')
}

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0

// Validate the display card before mutating the resident index. The SDK validates the timeline entry on put.
export function restoreCard(db: Timeline, { key, file }: SessionBatchSource, hit?: CachedSession) {
	const card = hit?.card
	const entry = hit?.entry
	if (!card || !entry || card.key !== key || entry.id !== key || entry.size !== file.size) return
	const { source, meta, activity, coverage } = card
	if (!sameVersion(source, file)) return
	if (!meta || !activity || !coverage || !strings(meta.models) || !strings(card.projectKeys) || typeof card.primary !== 'string') return
	if (![meta.model, meta.startedAt, meta.endedAt].every(value => value === undefined || typeof value === 'string')) return
	if (![activity.reasoningShareOfOutput, activity.toolRequestRate, card.tokens].every(value => value === undefined || Number.isFinite(value))) return
	if (![source.lineCount, source.recordCount, card.warningCount, card.requestCount].every(isCount)) return
	if (!coverageKeys.every(field => isCount(coverage[field]))) return
	if (
		!isCount(card.decodedBytes) ||
		typeof card.complete !== 'boolean' ||
		![card.sessionId, card.parentId].every(v => v === undefined || typeof v === 'string')
	)
		return
	if (!Array.isArray(entry.samples) || card.requestCount !== entry.samples.length || card.recordedTokens !== (entry.total ?? undefined)) return
	try {
		if (card.tokens !== tokenEvidence(entry.samples, card.recordedTokens).total) return
		db.put(entry)
		return card
	} catch {
		return undefined
	}
}
