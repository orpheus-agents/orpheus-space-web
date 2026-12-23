import { computed } from 'vue'
import { get } from '../api/client'
import type { Service } from '../api/generated'
import { useResource } from './useResource'
import { useCatalogOptions } from './useCatalogOptions'

/** One exact lookup per group, independent of the page and current search. */
export function useSelectedServices(selection: () => string[]) {
  const codes = computed(() => [...new Set(selection())].sort())
  return useResource(async signal => {
    const items: Service[] = []
    const selected = codes.value
    for (let i = 0; i < selected.length; i += 50) {
      const page = await get('/api/v1/services', { signal, query: { code: selected.slice(i, i + 50), limit: 50 } })
      items.push(...page.items)
    }
    return items
  }, () => JSON.stringify(codes.value), { interval: 30_000 })
}

export function useCatalogs(selection: () => string[]) {
  const selected = useSelectedServices(selection)
  const options = useCatalogOptions((signal, search, cursor) =>
    get('/api/v1/services', { signal, query: { search: search || undefined, cursor } }), true)
  const items = computed<Service[]>((previous) => {
    const byCode = new Map(options.items.value.map(item => [item.code, item]))
    // Keep metadata for checked rows through a key change or a failed lookup.
    const kept = new Set(selection())
    for (const item of previous ?? []) {
      if (kept.has(item.code) && !byCode.has(item.code)) byCode.set(item.code, item)
    }
    // An exact lookup takes precedence over an older page, including deletions.
    if (selected.data.value) {
      for (const code of kept) byCode.delete(code)
      for (const item of selected.data.value) byCode.set(item.code, item)
    }
    return [...byCode.values()].sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  })
  return {
    items, options, selected,
    disconnected: computed(() => selected.disconnected.value || !!options.error.value),
    pending: computed(() => selected.pending.value || options.pending.value),
    refresh: () => Promise.all([selected.refresh(), options.reload()]),
  }
}
