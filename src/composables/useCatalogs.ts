import { computed, shallowRef, watch } from 'vue'
import { get } from '../api/client'
import type { Service } from '../api/generated'
import { useResource } from './useResource'
import { useCatalogOptions } from './useCatalogOptions'

/** One exact lookup per group, independent of the page and current search. */
export function useSelectedServices(selection: () => string[]) {
  const codes = computed(() => [...new Set(selection())].sort())
  // Keep exact checks while the code is selected or visible on a loaded page.
  // An old page must not resurrect a deleted service when it is unchecked.
  const visible = shallowRef<string[]>([])
  type Detail = { revision: number; service?: Service }
  let revision = 0
  let loadingPage = 0
  const details = shallowRef(new Map<string, Detail>())
  const keep = computed(() => new Set([...codes.value, ...visible.value]))
  watch(keep, current => {
    // A request started before the latest exact check may still return this row.
    details.value = new Map([...details.value].filter(([code, detail]) =>
      current.has(code) || (loadingPage && detail.revision > loadingPage)))
  }, { flush: 'sync' })
  function remember(updates: Map<string, Detail>) {
    const next = new Map(details.value)
    for (const [code, update] of updates) {
      if (update.revision > (next.get(code)?.revision ?? 0)) next.set(code, update)
    }
    details.value = next
  }

  const resource = useResource(async signal => {
    const updates = new Map<string, Detail>()
    const items: Service[] = []
    const selected = codes.value
    for (let i = 0; i < selected.length; i += 50) {
      const version = ++revision
      const code = selected.slice(i, i + 50)
      const page = await get('/api/v1/services', { signal, query: { code, limit: 50 } })
      for (const key of code) updates.set(key, { revision: version })
      for (const service of page.items) updates.set(service.code, { revision: version, service })
      items.push(...page.items)
    }
    if (!signal.aborted) remember(updates)
    return items
  }, () => JSON.stringify(codes.value), { interval: 30_000 })

  async function loadPage(signal: AbortSignal, search: string, cursor?: string) {
    const version = ++revision
    loadingPage = version
    try {
      const page = await get('/api/v1/services', { signal, query: { search: search || undefined, cursor } })
      if (!signal.aborted) remember(new Map(page.items.map(service => [service.code, { revision: version, service }])))
      return page
    } finally {
      if (loadingPage === version) loadingPage = 0
    }
  }
  const resolved = computed(() => [...details.value].flatMap(([code, entry]) =>
    keep.value.has(code) && entry.service ? [entry.service] : []))
  const missing = computed(() => new Set([...details.value].filter(([, entry]) => !entry.service).map(([code]) => code)))
  return { ...resource, resolved, missing, loadPage, visible }
}

export function useCatalogs(selection: () => string[]) {
  const selected = useSelectedServices(selection)
  const options = useCatalogOptions(selected.loadPage, true)
  watch(options.items, rows => { selected.visible.value = rows.map(row => row.code) }, { flush: 'sync' })
  const items = computed(() => [...selected.resolved.value].sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
  return {
    items, options, selected,
    disconnected: computed(() => selected.disconnected.value || !!options.error.value),
    pending: computed(() => selected.pending.value || options.pending.value),
    refresh: () => Promise.all([selected.refresh(), options.reload()]),
  }
}
