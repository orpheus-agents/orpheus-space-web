import { computed, shallowRef, watch } from 'vue'
import { get } from '../api/client'
import type { Service } from '../api/generated'
import { useResource } from './useResource'
import { useCatalogOptions } from './useCatalogOptions'

/** One exact lookup per group, independent of the page and current search. */
export function useSelectedServices(selection: () => string[]) {
  const codes = computed(() => [...new Set(selection())].sort())
  // Keep only selected records. Missing entries also carry a revision so an
  // older catalog page cannot resurrect a service after an exact check.
  type Detail = { revision: number; service?: Service }
  let revision = 0
  const details = shallowRef(new Map<string, Detail>())
  watch(codes, keys => {
    const keep = new Set(keys)
    details.value = new Map([...details.value].filter(([code]) => keep.has(code)))
  }, { flush: 'sync' })
  function remember(updates: Map<string, Detail>) {
    const next = new Map(details.value)
    for (const code of codes.value) {
      const update = updates.get(code)
      if (update && update.revision > (next.get(code)?.revision ?? 0)) next.set(code, update)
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
    const page = await get('/api/v1/services', { signal, query: { search: search || undefined, cursor } })
    if (!signal.aborted) remember(new Map(page.items.map(service => [service.code, { revision: version, service }])))
    return page
  }
  const resolved = computed(() => [...details.value.values()].flatMap(entry => entry.service ?? []))
  return { ...resource, resolved, loadPage, details }
}

export function useCatalogs(selection: () => string[]) {
  const selected = useSelectedServices(selection)
  const options = useCatalogOptions(selected.loadPage, true)
  const items = computed<Service[]>((previous) => {
    const byCode = new Map(options.items.value.map(item => [item.code, item]))
    // A just-checked row may leave the search before its first exact lookup.
    const kept = new Set(selection())
    for (const item of previous ?? []) {
      if (kept.has(item.code) && !byCode.has(item.code)) byCode.set(item.code, item)
    }
    for (const [code, detail] of selected.details.value) {
      if (detail.service) byCode.set(code, detail.service)
      else byCode.delete(code)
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
