<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { useCatalogs } from '../composables/useCatalogs'
import type { Service } from '../api/generated'
import FieldError from './FieldError.vue'
import SkeletonBlock from './SkeletonBlock.vue'
const props = defineProps<{ modelValue: string[]; storedCodes: string[]; items: Service[] | null; unavailable: boolean; options?: ReturnType<typeof useCatalogs>['options']; missing: ReadonlySet<string>; error?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()
const { t } = useI18n()
const id = useId()
const search = ref('')
watch(search, value => props.options?.search(value))
function onEnter(event: KeyboardEvent) {
  if (!event.isComposing) event.preventDefault()
}
const searchInput = ref<HTMLInputElement>()
const available = computed(() => new Map(props.items?.map(item => [item.code, item])))
const matches = computed(() => props.options?.items.value.map(item => item.code).filter(code => available.value.has(code)) ?? [])
const entries = computed(() => {
  // Outside search, keep saved codes available for undo even when offline.
  const visible = search.value.trim() ? matches.value : [...available.value.keys(), ...props.storedCodes]
  const codes = new Set([...visible, ...props.modelValue])
  return [...codes].map(code => ({ code, service: available.value.get(code) }))
})
const selected = computed(() => entries.value.flatMap((entry) => entry.service && props.modelValue.includes(entry.code) ? [entry.service] : []))
const list = ref<HTMLUListElement>()
async function showMore(event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  const options = props.options
  if (!options || options.loadingMore.value) return
  const before = new Set(entries.value.map(entry => entry.code))
  if (!await options.more()) return
  await nextTick()
  if (event.detail || !list.value) return
  if (document.activeElement !== button && (button.isConnected || document.activeElement !== document.body)) return
  const choices = Array.from(list.value.querySelectorAll('input'))
  const first = choices.find(input => !before.has(input.value))
  if (first) first.focus()
  else if (!button.isConnected) (choices.at(-1) ?? searchInput.value)?.focus()
}
function select(code: string, checked: boolean) {
  emit('update:modelValue', checked ? [...props.modelValue, code].sort() : props.modelValue.filter((item) => item !== code))
}
</script>
<template>
  <fieldset :aria-describedby="`${id}-hint ${id}-error`" :aria-invalid="!!error">
    <legend class="caps mb-3 text-muted">{{ t('services.title') }}</legend>
    <p :id="`${id}-hint`" class="mb-3 text-sm text-muted">{{ t('services.hint') }}</p>
    <input v-if="options" ref="searchInput" v-model="search" type="search" class="field mb-3 w-full sm:max-w-sm" :aria-label="t('services.search')" :placeholder="t('services.search')" @keydown.enter="onEnter">
    <p v-if="unavailable" class="mb-3 text-sm text-muted">{{ t('catalog.unavailable') }}</p>
    <SkeletonBlock v-else-if="items === null || (options?.pending.value && !options.loaded.value)" height="3rem" />
    <p v-else-if="!search.trim() && !entries.length" class="text-sm text-muted">{{ t('services.emptyCatalog') }}</p>
    <div role="status" class="text-sm text-muted">
      <span v-if="search.trim() && options?.loaded.value && !matches.length">{{ t('services.noMatches') }}</span>
    </div>
    <ul ref="list" class="gap-x-8 lg:columns-2">
      <li v-for="(entry, index) in entries" :key="entry.code" class="break-inside-avoid py-1">
        <label class="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 text-sm sm:grid-cols-[auto_10rem_minmax(0,1fr)]">
          <input
            type="checkbox" class="mt-1 accent-accent" :value="entry.code" :checked="modelValue.includes(entry.code)"
            :aria-labelledby="`${id}-name-${index}`" :aria-describedby="entry.service || missing.has(entry.code) ? `${id}-description-${index}` : undefined"
            @change="select(entry.code, ($event.target as HTMLInputElement).checked)"
          >
          <span :id="`${id}-name-${index}`" class="min-w-0 break-words font-medium">{{ entry.service?.name ?? entry.code }}</span>
          <span v-if="entry.service || missing.has(entry.code)" :id="`${id}-description-${index}`" class="col-start-2 min-w-0 whitespace-pre-line break-words text-muted sm:col-start-3">{{ entry.service?.description ?? t('services.missing') }}</span>
        </label>
      </li>
    </ul>
    <button v-if="options?.next.value" type="button" class="button mt-3" :aria-disabled="options.loadingMore.value || options.pending.value" @click="showMore">{{ t('services.more') }}</button>
    <details v-if="selected.length" class="mt-3 text-sm">
      <summary class="cursor-pointer text-muted">{{ t('services.selectedEnv') }}</summary>
      <dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
        <template v-for="service in selected" :key="service.code">
          <dt class="text-muted">{{ service.name }}</dt>
          <dd class="flex flex-wrap gap-x-3 font-mono"><span v-for="name in service.env_names" :key="name" class="break-all">{{ name }}</span></dd>
        </template>
      </dl>
    </details>
    <FieldError :id="`${id}-error`" :message="error" />
  </fieldset>
</template>
