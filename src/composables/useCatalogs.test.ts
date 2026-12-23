import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { services } from '../test/fixtures'
import { useCatalogs, useSelectedServices } from './useCatalogs'

let wrapper: ReturnType<typeof mount>
afterEach(() => {
  wrapper.unmount()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
function within<T>(setup: () => T): T {
  let state!: T
  wrapper = mount(defineComponent({ setup() { state = setup(); return () => null } }))
  return state
}

it('looks up distinct selections in batches and does not publish an incomplete result', async () => {
  const calls: string[][] = []
  const codes = Array.from({ length: 51 }, (_, i) => 'service-' + i)
  vi.stubGlobal('fetch', async (url: string) => {
    const query = new URL(url, 'http://localhost').searchParams
    const code = query.getAll('code')
    calls.push(code)
    if (calls.length === 2) return Response.json({}, { status: 503 })
    return Response.json({ ...services(), items: code.map(key => ({ ...services().items[0], code: key })) })
  })
  const state = within(() => useSelectedServices(() => [...codes, codes[0]]))
  await flushPromises()
  expect(calls.map(batch => batch.length)).toEqual([50, 1])
  expect(state.disconnected.value).toBe(true)
  expect(state.data.value).toBeNull()
  await state.refresh()
  expect(state.data.value).toHaveLength(51)
})

it('preserves selected services while loading more or changing the search', async () => {
  vi.useFakeTimers()
  const [a, b] = services().items
  const codes = ref<string[]>([])
  vi.stubGlobal('fetch', async (url: string) => {
    const q = new URL(url, 'http://localhost').searchParams
    const page = services()
    if (q.has('code')) return Response.json({ ...page, items: [b] })
    if (q.has('cursor')) return Response.json({ ...page, items: [b], prev_cursor: 'first' })
    return Response.json({ ...page, items: q.has('search') ? [] : [a], next_cursor: q.has('search') ? null : 'more' })
  })
  const state = within(() => useCatalogs(() => codes.value))
  await flushPromises()
  expect(state.items.value).toEqual([a])
  await state.options.more()
  expect(state.items.value).toEqual([a, b])
  codes.value = [b.code]
  await flushPromises()
  state.options.search('unrelated')
  await vi.advanceTimersByTimeAsync(250)
  expect(state.items.value).toEqual([b])
  expect(state.options.next.value).toBeNull()
})

it('retries an unavailable first page without refreshing successful pages', async () => {
  vi.useFakeTimers()
  vi.spyOn(AbortSignal, 'any').mockImplementation(() => { throw new Error('Unsupported') })
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValueOnce(Response.json(services()))
  vi.stubGlobal('fetch', fetch)
  const state = within(() => useCatalogs(() => []))
  await flushPromises()
  expect(state.disconnected.value).toBe(true)
  await vi.advanceTimersByTimeAsync(5000)
  expect(state.disconnected.value).toBe(false)
  expect(state.items.value).toEqual(services().items)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('keeps checked metadata on failure, then reconciles removed services on success', async () => {
  vi.useFakeTimers()
  const [a, b] = services().items
  const codes = ref([a.code])
  let offline = false
  vi.stubGlobal('fetch', async (url: string) => {
    const q = new URL(url, 'http://localhost').searchParams
    if (q.has('code') && offline) return Response.json({}, { status: 503 })
    const items = q.has('code') && q.getAll('code').length === 1 ? [a] : [b]
    return Response.json({ ...services(), items })
  })
  const state = within(() => useCatalogs(() => codes.value))
  await flushPromises()
  expect(state.items.value).toEqual([a, b])
  offline = true
  codes.value = [a.code, b.code]
  expect(state.items.value).toEqual([a, b])
  await flushPromises()
  expect(state.disconnected.value).toBe(true)
  expect(state.items.value).toEqual([a, b])
  offline = false
  await state.selected.refresh()
  expect(state.items.value).toEqual([b])
})

it('retains the intersection on the card until a changed selection resolves', async () => {
  const [a, b] = services().items
  const codes = ref([a.code])
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...services(), items: [a] }))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...services(), items: [b] }))
  vi.stubGlobal('fetch', fetch)
  const state = within(() => useSelectedServices(() => codes.value))
  await flushPromises()
  codes.value = [a.code, b.code]
  expect(state.resolved.value).toEqual([a])
  await flushPromises()
  expect(state.disconnected.value).toBe(true)
  expect(state.resolved.value).toEqual([a])
  await state.refresh()
  expect(state.resolved.value).toEqual([b])
})

it('restores a missing selection on a newer search and removes it on a newer exact check', async () => {
  vi.useFakeTimers()
  const [a] = services().items
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url, 'http://localhost').searchParams
    return Response.json({ ...services(), items: params.has('search') ? [a] : [] })
  })
  const state = within(() => useCatalogs(() => [a.code]))
  await flushPromises()
  expect(state.items.value).toEqual([])
  state.options.search('Registry')
  await vi.advanceTimersByTimeAsync(250)
  expect(state.items.value).toEqual([a])
  await state.selected.refresh()
  expect(state.items.value).toEqual([])
})

it('uses the request order of each exact batch when a search finishes between batches', async () => {
  vi.useFakeTimers()
  const [a] = services().items
  const codes = [...Array.from({ length: 50 }, (_, i) => 'code-' + i), a.code]
  let release!: () => void
  const first = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url, 'http://localhost').searchParams
    if (params.getAll('code').length === 50) await first
    return Response.json({ ...services(), items: params.has('search') ? [a] : [] })
  })
  const state = within(() => useCatalogs(() => codes))
  await flushPromises()
  state.options.search('Registry')
  await vi.advanceTimersByTimeAsync(250)
  expect(state.items.value).toEqual([a])
  release()
  await flushPromises()
  expect(state.items.value).toEqual([])
})

it('does not reoffer a deleted row after unchecking it on the old page', async () => {
  vi.useFakeTimers()
  const [a] = services().items
  const codes = ref<string[]>([])
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url, 'http://localhost').searchParams
    return Response.json({ ...services(), items: params.has('code') ? [] : [a] })
  })
  const state = within(() => useCatalogs(() => codes.value))
  await flushPromises()
  expect(state.items.value).toEqual([a])
  codes.value = [a.code]
  await flushPromises()
  expect(state.items.value).toEqual([])
  codes.value = []
  await flushPromises()
  expect(state.items.value).toEqual([])
  state.options.search('restored')
  await vi.advanceTimersByTimeAsync(250)
  expect(state.items.value).toEqual([a])
})

it('retains a confirmed missing code when a new selection lookup fails', async () => {
  const codes = ref(['retired'])
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...services(), items: [] }))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const state = within(() => useSelectedServices(() => codes.value))
  await flushPromises()
  codes.value = ['retired', 'another']
  expect([...state.missing.value]).toEqual(['retired'])
  await flushPromises()
  expect(state.disconnected.value).toBe(true)
  expect([...state.missing.value]).toEqual(['retired'])
})

it('keeps a newer deletion through an uncheck while an old search is pending', async () => {
  vi.useFakeTimers()
  const [a] = services().items
  const codes = ref([a.code])
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  let removed = false
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url, 'http://localhost').searchParams
    const items = removed ? [] : [a]
    if (params.get('search') === 'held') await held
    return Response.json({ ...services(), items })
  })
  const state = within(() => useCatalogs(() => codes.value))
  await flushPromises()
  state.options.search('held')
  await vi.advanceTimersByTimeAsync(250)
  removed = true
  await state.selected.refresh()
  codes.value = []
  release()
  await flushPromises()
  expect(state.items.value).toEqual([])
})

it('retains the accumulated service pages and next cursor through a failed refresh', async () => {
  const [a, b] = services().items
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...services(), items: [a], next_cursor: 'more' }))
    .mockResolvedValueOnce(Response.json({ ...services(), items: [b], next_cursor: 'last' }))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const state = within(() => useCatalogs(() => []))
  await flushPromises()
  expect(await state.options.more()).toBe(true)
  await state.refresh()
  expect(state.disconnected.value).toBe(true)
  expect(state.items.value).toEqual([a, b])
  expect(state.options.next.value).toBe('last')
})

it('does not report an applied page when refresh cancels the append', async () => {
  const [a] = services().items
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', async (url: string) => {
    if (new URL(url, 'http://localhost').searchParams.has('cursor')) await held
    return Response.json({ ...services(), items: [a], next_cursor: 'more' })
  })
  const state = within(() => useCatalogs(() => []))
  await flushPromises()
  const pending = state.options.more()
  await state.refresh()
  release()
  expect(await pending).toBeFalsy()
  expect(state.items.value).toEqual([a])
})

it('retries a failed first page even after a successful append', async () => {
  vi.useFakeTimers()
  const [a, b] = services().items
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...services(), items: [a], next_cursor: 'more' }))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...services(), items: [b] }))
    .mockResolvedValueOnce(Response.json({ ...services(), items: [b] }))
  vi.stubGlobal('fetch', fetch)
  const state = within(() => useCatalogs(() => []))
  await flushPromises()
  await state.refresh()
  await state.options.more()
  expect(state.disconnected.value).toBe(true)
  await vi.advanceTimersByTimeAsync(5000)
  expect(state.disconnected.value).toBe(false)
  expect(state.items.value).toEqual([b])
})
