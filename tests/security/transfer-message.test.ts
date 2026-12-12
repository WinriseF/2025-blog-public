import { expect, it, vi } from 'vitest'
import { getStore } from '@edgeone/pages-blob'
import { onRequest } from '../../edge-functions/api/transfer/[[default]].js'
import { MemoryBlobStore } from '../helpers/edgeone-blob-mock'
import { decodeMessage, messageFile, messageError, messageSize } from '../../src/lib/transfer-message'
import { createRelayTransfer, openRelayTransfer } from '../../src/lib/transfer-relay'
import { TRANSFER_LIMITS } from '../../src/lib/transfer-types'

vi.mock('@edgeone/pages-blob', () => ({ getStore: vi.fn(), PreconditionFailedError: Error }))
vi.mock('../../edge-functions/api/transfer/cos-download-url.js', () => ({
	createDownloadUrl: async (_: unknown, key: string) => ({ url: 'https://upload.invalid/' + encodeURIComponent(key) })
}))

const { maxMessageBytes: limit, publicRelayChunkBytes: chunk } = TRANSFER_LIMITS
const image = (bytes: number) => new File([new Uint8Array(bytes).fill(189)], '同名截图.png', { type: 'image/png' })
const api = (path: string, init?: RequestInit) =>
	onRequest({ request: new Request('https://relay.example/api/transfer/' + path, init), env: { TRANSFER_RATE_SALT: 'test' } })

it.each(['message', 'text'] as const)('round trips exactly 8 MiB of %s through the Edge handler using one code and two encrypted chunks', async kind => {
	const store = new MemoryBlobStore()
	vi.mocked(getStore).mockReturnValue(store as unknown as ReturnType<typeof getStore>)
	const uploads = new Map<string, ArrayBuffer>()
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (!url.startsWith('https://upload.invalid/')) return api(url, init)
		if (init?.method === 'PUT') uploads.set(url, init.body as ArrayBuffer)
		return new Response(uploads.get(url))
	})
	const images = kind === 'message' ? [image(chunk + 1), image(21)] : []
	const caption = '第一行\n第二行 🐾'
	const text = caption + 'x'.repeat(limit - messageSize({ text: caption, images }))
	const password = 'test secret'
	const result = await createRelayTransfer({ kind, file: null, text, images, password, createUrl: 'create', completeUrl: 'complete' })
	const meta = await (await api('meta?code=' + result.code)).json()
	expect(meta).toMatchObject({ kind, size: limit, chunkCount: 2, chunkSize: chunk })
	expect(JSON.stringify([...store.json.values()])).not.toMatch(/同名截图|第一行|test secret/)
	expect(uploads.size).toBe(2)
	for (const bytes of uploads.values()) expect(bytes.byteLength).toBe(chunk + 16)
	const receive = { code: result.code, password, metaUrl: 'meta?code=' + result.code, openUrl: 'open', receivedUrl: 'received' }
	await expect(openRelayTransfer({ ...receive, password: 'wrong password' })).rejects.toThrow('密码不正确')
	const opened = await openRelayTransfer(receive)
	expect(opened.text === text).toBe(true)
	expect(opened.images?.length ?? 0).toBe(images.length)
	for (const [i, file] of (opened.images ?? []).entries()) {
		expect(file.name).toBe(images[i].name)
		expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(await images[i].arrayBuffer()))).toBe(true)
	}
	expect(store.deleted.filter(key => key.endsWith('.bin'))).toHaveLength(2)
	await expect(openRelayTransfer(receive)).rejects.toThrow('没有找到')
})

it('preserves images without text and rejects excess or malformed attachments', async () => {
	const images = Array.from({ length: 9 }, () => image(1))
	const blob = messageFile('', images)
	expect(messageSize({ text: '', images })).toBe(blob.size)
	expect(messageError(images, blob.size)).toBeUndefined()
	const bytes = new Uint8Array(await blob.arrayBuffer())
	expect(decodeMessage(bytes).images).toHaveLength(9)
	expect(decodeMessage(bytes).text).toBe('')
	expect(() => decodeMessage(bytes.slice(0, -1))).toThrow('图文消息')
	expect(messageError([...images, image(1)], 100)).toContain('9')
	expect(messageError([image(0)], 100)).toBeTruthy()
	expect(messageError([], limit)).toBeUndefined()
	expect(messageError([], limit + 1)).toContain('8 MB')
	expect(messageError([], 0)).toBeTruthy()
	for (const entry of [{ size: -1 }, { size: 2 }, { type: 'text/html' }, { name: 42 }]) {
		const header = { version: 1, images: [{ name: 'a.png', type: 'image/png', size: 1, ...entry }] }
		expect(() => decodeMessage(new TextEncoder().encode(JSON.stringify(header) + '\na'))).toThrow('图文消息')
	}
})

it.each(['message', 'text'])('enforces the same two-chunk limit at the edge for %s', async kind => {
	const store = new MemoryBlobStore()
	vi.mocked(getStore).mockReturnValue(store as unknown as ReturnType<typeof getStore>)
	const send = (size: number, chunkCount: number) =>
		api('create', {
			method: 'POST',
			body: JSON.stringify({
				kind,
				name: 'message',
				size,
				chunkCount,
				chunkSize: chunk,
				chunked: true,
				salt: 'a'.repeat(22),
				proof: 'b'.repeat(43),
				chunks: [0, 1].map(index => ({ index, iv: String(index).repeat(16), plainSize: chunk }))
			})
		})
	expect((await send(limit + 1, 3)).status).toBe(413)
	expect((await send(limit, 1)).status).toBe(400)
	expect((await send(limit, 2)).status).toBe(200)
	expect(store.uploadUrls).toHaveLength(2)
})
