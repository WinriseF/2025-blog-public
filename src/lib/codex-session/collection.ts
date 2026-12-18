import type { TimelineAnalysis, TimelineFile, TimelineFilter, createTimeline } from '@winrisef/codex-session'
import type { CachedSession, SessionBatchSource, SessionCollectionFilters, SessionSummary } from './types'
import { MiB } from './storage'

export type Timeline = Awaited<ReturnType<typeof createTimeline>>
export const UNKNOWN_PROJECT = '__unknown_project__'

export function normalizeProjectKey(cwd?: string | null) {
	const normalized = cwd?.trim().replace(/\\/g, '/').replace(/\/+$/, '')
	if (!normalized) return UNKNOWN_PROJECT
	return /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized
}

export function projectLabel(key: string) {
	if (key === UNKNOWN_PROJECT) return '未知项目'
	return key.split('/').filter(Boolean).at(-1) ?? key
}

export function localDateKey(timestamp?: string | Date) {
	if (!timestamp) return
	const date = typeof timestamp === 'string' ? new Date(timestamp) : timestamp
	if (Number.isNaN(date.getTime())) return
	return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

// Keep steps and turns in the Worker. Only this card is needed for the virtual list.
export function sessionCard(
	source: SessionBatchSource,
	entry: TimelineFile,
	{ summary, activity, truncatedFields, opaqueExecs, unlinkedContinuations, unlinkedResults }: TimelineAnalysis
): SessionSummary {
	const { file, key, relativePath } = source
	const projects = new Set([normalizeProjectKey(entry.cwd)])
	const counts = new Map<string, number>()
	let primary = normalizeProjectKey(entry.cwd)
	const models = new Set(entry.models)
	for (const step of entry.samples) {
		if (step.model) models.add(step.model)
		const project = normalizeProjectKey(step.cwd)
		projects.add(project)
		if (project === UNKNOWN_PROJECT || entry.cwd) continue
		const count = (counts.get(project) ?? 0) + 1
		counts.set(project, count)
		if (count > (counts.get(primary) ?? 0)) primary = project
	}
	if (projects.size > 1) projects.delete(UNKNOWN_PROJECT)
	return {
		key,
		relativePath,
		primary,
		projectKeys: [...projects],
		source: { name: file.name, lastModified: file.lastModified, size: file.size, lineCount: summary.lineCount, recordCount: summary.recordCount },
		meta: { startedAt: entry.startedAt ?? undefined, endedAt: entry.endedAt ?? undefined, model: entry.model ?? undefined, models: [...models] },
		tokens: entry.total ?? undefined,
		scope: summary.tokenUsage.scope,
		requestCount: activity.requestCount,
		warningCount: summary.diagnostics.warningCount ?? summary.diagnostics.count,
		coverage: { truncatedFields, opaqueExecs, unlinkedContinuations, unlinkedResults },
		activity: { reasoningShareOfOutput: activity.reasoningShareOfOutput ?? undefined, toolRequestRate: activity.toolRequestRate ?? undefined }
	}
}

function strings(value: unknown) {
	return Array.isArray(value) && value.every(item => typeof item === 'string')
}

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0

// Validate the display card before mutating the resident index. The SDK validates the timeline entry on put.
export function restoreCard(db: Timeline, { key, file, relativePath }: SessionBatchSource, hit?: CachedSession) {
	const card = hit?.card
	const entry = hit?.entry
	if (!card || !entry || card.key !== key || entry.id !== key || entry.size !== file.size || card.relativePath !== relativePath) return
	const { source, meta, activity, coverage } = card
	if (!source || source.name !== file.name || source.size !== file.size || source.lastModified !== file.lastModified) return
	if (!meta || !activity || !coverage || !strings(meta.models) || !strings(card.projectKeys) || typeof card.primary !== 'string') return
	if (![meta.model, meta.startedAt, meta.endedAt].every(value => value === undefined || typeof value === 'string')) return
	if (![activity.reasoningShareOfOutput, activity.toolRequestRate, card.tokens].every(value => value === undefined || Number.isFinite(value))) return
	if (
		![
			source.lineCount,
			source.recordCount,
			card.warningCount,
			card.requestCount,
			coverage.truncatedFields,
			coverage.opaqueExecs,
			coverage.unlinkedContinuations,
			coverage.unlinkedResults
		].every(isCount)
	)
		return
	if (card.requestCount !== entry.samples?.length || card.tokens !== (entry.total ?? undefined)) return
	try {
		db.put(entry)
		return card
	} catch {
		return undefined
	}
}

export function queryCollection(db: Timeline, { projectKey, model, fileSize, dateFrom, dateTo, order = 'newest' }: SessionCollectionFilters) {
	const base: TimelineFilter = { project: projectKey, model, ...(fileSize === 'underMiB' ? { maxBytes: MiB } : { minBytes: fileSize }) }
	const filter = { ...base, dateFrom, dateTo }
	const metrics = db.query(filter)
	const chart = dateFrom || dateTo ? db.query(base).daily : metrics.daily
	const rank = (by: typeof order) => {
		const ids: string[] = []
		for (let offset = 0; offset < metrics.sourceIds.length; offset += 1000)
			for (const item of db.storageRanking({ ...filter, order: by, offset, limit: 1000 })) ids.push(item.sourceId)
		return ids
	}
	const largest = rank('largest')
	return { metrics, chart, projectKey, model, fileSize, order, largest, ordered: order === 'largest' ? largest : rank(order) }
}

export type CollectionView = ReturnType<typeof queryCollection>
