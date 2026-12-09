import { describe, expect, it, vi } from 'vitest'
import { VersionControlBridge } from '../../src/lib/version-control/bridge'

describe('VersionControlBridge behavior', () => {
  it('wraps request ids back to 1 instead of exposing zero', () => {
    const bridge = new VersionControlBridge() as any
    bridge.requestId = 0xffffffff
    expect(bridge.nextRequestId()).toBe(1)
  })

  it('rejects oversized control frames before writing to the transport', async () => {
    const bridge = new VersionControlBridge() as any
    bridge.writer = { write: vi.fn(async () => {}) }
    await expect(bridge.writeFrame({ payload: 'x'.repeat(70 * 1024) })).rejects.toThrow(/命令过大/)
    expect(bridge.writer.write).not.toHaveBeenCalled()
  })

  it('close rejects pending requests and preview streams exactly once', () => {
    const bridge = new VersionControlBridge() as any
    const pending = { reject: vi.fn(), resolve: vi.fn() }
    const stream = { reject: vi.fn(), resolve: vi.fn(), kind: 'text' }
    bridge.pending.set(1, pending); bridge.streams.set(1, stream)
    bridge.transport = { close: vi.fn() }
    bridge.close(); bridge.close()
    expect(pending.reject).toHaveBeenCalledTimes(1)
    expect(stream.reject).toHaveBeenCalledTimes(1)
    expect(bridge.transport.close).toHaveBeenCalledTimes(1)
  })
})
