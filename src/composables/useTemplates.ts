import { computed, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { get } from '../api/client'
import { PathsApiV1TemplatesGetParametersQueryHarness as QueryHarness, TemplateHarnesses, type ProfileHarness, type Template } from '../api/generated'
import { useResource } from './useResource'
import { useCatalogOptions } from './useCatalogOptions'

/** What is known about a stored template reference. A failed or pending check is never reported as missing. */
export type TemplateState = 'empty' | 'loading' | 'unavailable' | 'active' | 'inactive' | 'missing' | 'incompatible'

/** Resolves one reference by its exact stored name, active or not, independently of any page of options. */
export function useTemplate(name: MaybeRefOrGetter<string>, harness?: MaybeRefOrGetter<ProfileHarness | undefined>) {
  const resource = useResource(
    (signal) => get('/api/v1/templates', { signal, query: { name: toValue(name) } }),
    () => toValue(name) || null,
    { interval: 30_000 },
  )
  const template = computed<Template | null>(() => (toValue(name) ? (resource.data.value?.items[0] ?? null) : null))
  const state = computed<TemplateState>(() => {
    if (!toValue(name)) return 'empty'
    if (resource.data.value) {
      if (!template.value) return 'missing'
      if (!template.value.active) return 'inactive'
      const selected = toValue(harness)
      return selected && !template.value.harnesses.includes(TemplateHarnesses[selected]) ? 'incompatible' : 'active'
    }
    return resource.error.value ? 'unavailable' : 'loading'
  })
  return {
    template,
    state,
    disconnected: computed(() => !!toValue(name) && resource.disconnected.value),
    pending: computed(() => !!toValue(name) && resource.pending.value),
    refresh: resource.refresh,
  }
}

/** Available templates, searched and paginated by the server. */
export function useTemplateOptions(harness: MaybeRefOrGetter<ProfileHarness | undefined>) {
  const options = useCatalogOptions<Template>(async (signal, name_contains, cursor) => {
    const selected = toValue(harness)
    if (!selected) return { items: [], next_cursor: null }
    return get('/api/v1/templates', { signal, query: { active: true, harness: QueryHarness[selected], name_contains: name_contains || undefined, cursor } })
  })
  watch(() => toValue(harness), options.reload, { flush: 'sync' })
  return { ...options, needsProfile: computed(() => !toValue(harness)) }
}
