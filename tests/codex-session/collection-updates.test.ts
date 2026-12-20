import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { createTimeline, timelineSnapshot } from '@winrisef/codex-session'
import { usageBuckets } from '@winrisef/codex-session/audit'
import { LiveSession } from '../../src/lib/codex-session/live-session'
import { importSessions } from '../../src/lib/codex-session/import-sessions'
import { usageVersion, restoreUsage } from '../../src/lib/codex-session/usage-breakdown'
import catalog from '../../src/config/codex-api-pricing.json'

const raw = readFileSync(new URL('./fixtures/basic-rollout.jsonl', import.meta.url), 'utf8').replaceAll('gpt-test', 'gpt-5.4')
const file = (body = raw, version = 1) => new File([body], 'a.jsonl', { lastModified: version })

it('validates every previous byte before appending, including a partial last line', async () => {
	const db = await createTimeline()
	const live = new LiveSession(db, timelineSnapshot)
	try {
		const extra = JSON.stringify({ type: 'token_usage_record', payload: { response_id: 'x', usage: { total_tokens: 70, input_tokens: 70 } } })
		const prefix = raw.trimEnd() + '\n' + extra.slice(0, 20)
		const first = await live.read({ key: 'a', file: file(prefix) })
		expect(first?.offset).toBe(0)
		const appended = await live.read({ key: 'a', file: file(prefix + extra.slice(20), 2) })
		expect(appended?.offset).toBe(file(prefix).size)
		expect(db.query().total.total).toBe(220)
		const changed = await live.read({ key: 'a', file: file(raw.replaceAll('demo', 'new-project') + ' '.repeat(300), 3) })
		expect(changed?.offset).toBe(0)
		expect(db.query().total.total).toBe(150)
		expect(db.query().projects[0].key).toBe('c:/new-project')
		expect(await live.read({ key: 'a', file: new File([gzipSync(raw)], 'a.jsonl.gz') })).toBeUndefined()
	} finally {
		live.clear()
		db.dispose()
	}
})

it('refreshes only changed sources and removes deleted or unreadable entries', async () => {
	const db = await createTimeline()
	try {
		const a = { key: 'a', file: file() },
			b = { ...a, key: 'b' }
		const { sessions } = await importSessions(db, [a, b], undefined, () => {})
		const resident = new Map(sessions.map(s => [s.key, s]))
		Object.defineProperty(a.file, 'stream', {
			value: () => {
				throw Error('must not reread')
			}
		})
		const changed = { key: 'c', file: file(raw + ' ', 2) }
		const next = await importSessions(db, [a, changed], undefined, () => {}, { resident })
		expect(next.sessions[0]).toBe(resident.get('a'))
		expect(db.query().sourceIds.sort()).toEqual(['a', 'c'])
		const bad = await importSessions(db, [{ key: 'c', file: file('!', 3) }], undefined, () => {}, { resident: new Map(next.sessions.map(s => [s.key, s])) })
		expect(bad.failures).toHaveLength(1)
		expect(db.query().sourceIds).toEqual([])
	} finally {
		db.dispose()
	}
})

it('only reuses aggregate statistics under the matching timezone, price catalog and valid step counts', async () => {
	const db = await createTimeline()
	try {
		const {
			changed: [{ card, entry }]
		} = await importSessions(db, [{ key: 'sample', file: file() }], new Map(), () => {})
		const rows = usageBuckets(entry, card, catalog)
		const version = await usageVersion()
		expect(restoreUsage({ version, rows }, version, card.requestCount)).toBe(rows)
		expect(restoreUsage({ version, rows }, 'stale', card.requestCount)).toBeUndefined()
		expect(restoreUsage({ version, rows }, version, card.requestCount + 1)).toBeUndefined()
		expect(restoreUsage({ version, rows: [{ ...rows[0], cost: NaN }] }, version, card.requestCount)).toBeUndefined()
	} finally {
		db.dispose()
	}
})
