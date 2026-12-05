import { Facet, StateEffect, Text } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'

type Input = HTMLInputElement | HTMLTextAreaElement
export type PendingBlock = { start: number; source: string; value: string }
type Draft = {
	input: Input
	start: number
	source: string
	preview: () => string | null
	commit: (start: number) => boolean
	composing: boolean
	waiting: ((ok: boolean) => void)[]
}

/** Coordinates pending inputs with the source document, even if the viewport recycles their DOM. */
export class BlockEdits {
	private active?: Draft
	private restored?: PendingBlock
	constructor(private readonly notify: (dirty: boolean) => void = () => {}) {}

	get position() { return this.active?.start ?? this.restored?.start }

	restore(input?: PendingBlock) { this.restored = input }
	pendingInput(): PendingBlock | undefined {
		const draft = this.active
		if (!draft) return this.restored
		return { start: draft.start, source: draft.source, value: draft.input.value }
	}

	resume(start: number, source: string) {
		if (this.restored?.start === start && this.restored.source === source) {
			const value = this.restored.value
			this.restored = undefined
			return value
		}
		const draft = this.active
		if (draft && !draft.input.isConnected && draft.start === start && draft.source === source) {
			const value = draft.input.value
			this.cancel(draft.input)
			return value
		}
	}
	begin(input: Input, start: number, source: string, commit: Draft['commit'], preview: Draft['preview']) {
		const previous = this.active
		if (previous?.input === input) return true
		if (previous && this.flush() !== true) {
			previous.input.focus()
			return false
		}
		this.active = { input, start, source, commit, preview, composing: false, waiting: [] }
		return true
	}
	snapshot(doc: Text) {
		if (this.restored) return null
		const draft = this.active
		if (!draft || doc.sliceString(draft.start, draft.start + draft.source.length) !== draft.source) return doc
		const text = draft.preview()
		if (text === null) return null
		return text === draft.source ? doc : doc.replace(draft.start, draft.start + draft.source.length, Text.of(text.split('\n')))
	}
	update(update: ViewUpdate) {
		const draft = this.active
		if (!draft || !update.docChanged) return
		draft.start = update.changes.mapPos(draft.start, 1)
		if (update.state.sliceDoc(draft.start, draft.start + draft.source.length) !== draft.source) this.cancel(draft.input)
	}
	dirty(changed: boolean) { this.notify(changed) }
	composition(input: Input, composing: boolean) {
		const draft = this.active
		if (draft?.input !== input) return
		draft.composing = composing
		if (!composing && draft.waiting.length) queueMicrotask(() => {
			if (this.active === draft) this.flush()
		})
	}
	cancel(input: Input) {
		if (this.active?.input !== input) return
		const draft = this.active
		this.active = undefined
		this.notify(false)
		for (const resolve of draft.waiting) resolve(false)
	}
	flush(): boolean | Promise<boolean> {
		const draft = this.active
		if (!draft) return true
		if (draft.composing) return new Promise(resolve => draft.waiting.push(resolve))
		this.active = undefined
		const ok = draft.commit(draft.start)
		if (ok) this.notify(false)
		else this.active = draft
		for (const resolve of draft.waiting.splice(0)) resolve(ok)
		return ok
	}
	blur(input: Input) {
		// A blur can originate inside CodeMirror's own viewport update.
		queueMicrotask(() => {
			if (this.active?.input === input && input.ownerDocument.activeElement !== input) void this.flush()
		})
	}
}
export const blockEdits = Facet.define<BlockEdits, BlockEdits>({ combine: values => values[0] ?? new BlockEdits() })

export function patchBlock(view: EditorView, start: number, original: string, edit: { from: number; to: number; insert: string }, anchor?: number) {
	if (view.state.readOnly || view.state.sliceDoc(start, start + original.length) !== original) return false
	const changes = { from: start + edit.from, to: start + edit.to, insert: edit.insert }
	view.dispatch({ changes, selection: anchor === undefined ? undefined : { anchor: start + anchor }, userEvent: 'input.block' })
	return true
}

export const blockedReplacement = StateEffect.define<void>()
