import { computed, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ApiError, get, write, isScheduleForbidden } from '../api/client'
import { SessionMode, Status, type CreateSchedule } from '../api/generated'
import { useCatalogs } from './useCatalogs'
import { useResource } from './useResource'
import { useTemplate, useTemplateOptions } from './useTemplates'
import { useProfile, useProfileOptions } from './useProfiles'
import { useSettings } from './useSettings'
import { useAction } from './useAction'
import { useToasts } from './useToasts'
import { useAuthSession, useRefreshAuth } from './useAuth'

const FIELDS = ['name', 'prompt', 'cron', 'timezone', 'status', 'model', 'owner_email', 'session_mode', 'services', 'profile', 'template'] as const
export type Field = (typeof FIELDS)[number]
/** Space explains why a stored template cannot be selected; other problems use the field's own message. */
const TEMPLATE_PROBLEMS: Partial<Record<string, string>> = { incompatible_harness: 'template.state.incompatible', template_inactive: 'template.state.inactive', template_not_found: 'template.state.missing' }
const PROFILE_PROBLEMS: Partial<Record<string, string>> = { profile_inactive: 'profile.state.inactive', profile_not_found: 'profile.state.missing', account_inactive: 'profile.state.accountInactive' }

export function useScheduleEditor() {
  const route = useRoute(),
    router = useRouter()
  const { t, te } = useI18n()
  const { push } = useToasts()
  const id = typeof route.params.id === 'string' ? route.params.id : undefined
  const { timeZone } = useSettings()
  const session = useAuthSession()
  const refreshAuth = useRefreshAuth()
  const canManageAll = computed(() => session.value?.can_manage_all === true)
  const canSave = ref(false)
  const form = reactive({
    name: '',
    prompt: '',
    cron: '0 9 * * *',
    timezone: timeZone.value,
    status: Status.active,
    model: '',
    profile: '',
    template: '',
    owner_email: id ? '' : (session.value?.user?.email ?? ''),
    session_mode: SessionMode.new,
    services: [] as string[],
  })
  const storedServices = ref<string[]>([])
  const catalogs = useCatalogs(() => [...storedServices.value, ...form.services])
  watch(catalogs.options.loadingMore, (loading, _, onCleanup) => {
    if (!loading) return
    const timer = setTimeout(() => push(t('common.working')), 1500)
    onCleanup(() => clearTimeout(timer))
  })
  watch(catalogs.options.moreError, error => { if (error) push(t('services.moreFailed')) })
  let originalSelection: { profile: string; template: string } | undefined
  // A new schedule starts with the configured default only after an exact check finds it active and compatible;
  // there is no fallback to the first available template. One lookup serves the default and the choice.
  const resolvingDefault = ref(!id)
  const resolvingProfile = ref(!id)
  const settings = useResource((signal) => get('/api/v1/schedules/settings', { signal }), () => (resolvingDefault.value || resolvingProfile.value ? 'settings' : null), { interval: 30_000 })
  const defaultProfile = computed(() => resolvingProfile.value ? (settings.data.value?.default_profile ?? '') : '')
  const profileLookup = useProfile(() => form.profile || defaultProfile.value)
  watch([profileLookup.state, () => form.profile], ([state, name]) => {
    if (!resolvingProfile.value) return
    if (name) resolvingProfile.value = false
    else if (defaultProfile.value && ['inactive', 'accountInactive', 'missing'].includes(state)) resolvingProfile.value = false
    else if (defaultProfile.value && state === 'active') {
      form.profile = defaultProfile.value
      resolvingProfile.value = false
    }
  })
  const profile = {
    current: computed(() => form.profile ? profileLookup.profile.value : null),
    state: computed(() => form.profile ? profileLookup.state.value : 'empty'),
    resolvingDefault: resolvingProfile,
    options: useProfileOptions(),
    disconnected: computed(() => profileLookup.disconnected.value || settings.disconnected.value),
    pending: computed(() => profileLookup.pending.value || (resolvingProfile.value && settings.pending.value)),
    refresh: () => Promise.all([profileLookup.refresh(), settings.refresh(), profile.options.reload()]),
  }
  const harness = computed(() => profile.current.value?.harness)
  const defaultTemplate = computed(() => (resolvingDefault.value ? (settings.data.value?.default_template ?? '') : ''))
  const lookup = useTemplate(() => form.template || defaultTemplate.value, harness)
  watch([lookup.state, () => form.template, profile.state], ([state, template]) => {
    if (!resolvingDefault.value) return
    if (template) resolvingDefault.value = false
    else if (defaultTemplate.value && (state === 'inactive' || state === 'missing' || state === 'incompatible')) resolvingDefault.value = false
    else if (defaultTemplate.value && state === 'active' && profile.state.value === 'active') {
      form.template = defaultTemplate.value
      resolvingDefault.value = false
    }
  })
  const template = {
    current: computed(() => (form.template ? lookup.template.value : null)),
    state: computed(() => (form.template ? lookup.state.value : 'empty')),
    resolvingDefault: computed(() => resolvingDefault.value && !!harness.value),
    options: useTemplateOptions(harness),
    disconnected: computed(() => lookup.disconnected.value || settings.disconnected.value),
    pending: computed(() => lookup.pending.value || (resolvingDefault.value && settings.pending.value)),
    refresh: () => Promise.all([lookup.refresh(), settings.refresh(), template.options.reload()]),
  }
  /** Server-side validation problems by field; the API names the field, the dictionary explains it. */
  const fieldErrors = reactive<Partial<Record<Field, string>>>({})
  const error = shallowRef<unknown>(null),
    loading = ref(true)
  const times = ref<string[]>([]),
    previewBusy = ref(false)
  const controller = new AbortController()
  let previewController: AbortController | undefined
  let attempt: { key: string; body: string } | undefined
  const action = useAction()
  for (const field of FIELDS) watch(() => form[field], () => delete fieldErrors[field], { deep: true })
  // Exact lookups can recover or change while both selected names stay the same.
  watch([() => form.profile, template.state], () => delete fieldErrors.template)
  watch(profile.state, () => delete fieldErrors.profile)
  /** Maps a 422 to its fields; returns false for any other error. */
  function applyProblem(cause: unknown, fields: readonly Field[] = FIELDS): boolean {
    if (!(cause instanceof ApiError) || cause.status !== 422) return false
    let matched = false
    for (const detail of cause.problem?.details ?? []) {
      const field = fields.find((name) => detail.path[0] === 'body' && detail.path[1] === name)
      if (!field) continue
      const specific = field === 'template' ? TEMPLATE_PROBLEMS[detail.code] : field === 'profile' ? PROFILE_PROBLEMS[detail.code] : undefined
      // The selection changed in Orpheus after the last check: show its current state too.
      if (field === 'template') {
        void template.refresh()
        if (detail.code === 'incompatible_harness') void profileLookup.refresh()
      }
      if (field === 'profile') void profileLookup.refresh()
      fieldErrors[field] = specific ? t(specific) : te(`validation.${field}`) ? t(`validation.${field}`) : t(`validation.${detail.code}`)
      matched = true
    }
    return matched
  }
  async function load() {
    loading.value = true
    canSave.value = false
    error.value = null
    try {
      await refreshAuth()
      if (controller.signal.aborted) return
      if (!id && !session.value?.write_access) {
        push(t('schedule.emailRequired'))
        await router.replace('/schedules')
        return
      }
      const task = id ? await get('/api/v1/schedules/{id}', { signal: controller.signal, path: { id } }) : undefined
      if (controller.signal.aborted) return
      if (task && !task.can_edit) {
        push(t(task.deleted_at ? 'schedule.deleted' : !session.value?.write_access ? 'schedule.emailRequired' : 'schedule.forbidden'))
        await router.replace(`/schedules/${id}`)
        return
      }
      canSave.value = true
      if (!id && !canManageAll.value) form.owner_email = session.value?.user?.email ?? ''
      if (task) {
        originalSelection = { profile: task.profile, template: task.template }
        storedServices.value = [...task.services]
        Object.assign(form, {
          name: task.name,
          profile: task.profile,
          template: task.template,
          prompt: task.prompt,
          cron: task.cron,
          timezone: task.timezone,
          status: task.status,
          model: task.model ?? '',
          owner_email: task.owner_email ?? '',
          session_mode: task.session_mode,
          services: [...task.services],
        })
      }
    } catch (cause) {
      if (!controller.signal.aborted) error.value = cause
    } finally {
      if (!controller.signal.aborted) loading.value = false
    }
  }
  async function preview() {
    previewController?.abort()
    previewController = new AbortController()
    const signal = previewController.signal
    previewBusy.value = true
    times.value = []
    delete fieldErrors.cron
    delete fieldErrors.timezone
    try {
      const result = await write('post', '/api/v1/schedules/preview', { signal, body: { cron: form.cron, timezone: form.timezone } })
      if (!signal.aborted) times.value = result.times
    } catch (cause) {
      if (!signal.aborted && !applyProblem(cause, ['cron', 'timezone'])) push(t('common.requestFailed'))
    } finally {
      if (!signal.aborted) previewBusy.value = false
    }
  }
  function invalidatePreview() {
    previewController?.abort()
    times.value = []
    previewBusy.value = false
  }
  function payload(): CreateSchedule {
    const body: CreateSchedule = { ...form, model: form.model.trim() || null, owner_email: form.owner_email.trim() || null, services: [...form.services].sort() }
    if (!canManageAll.value) {
      if (id) delete body.owner_email
      else body.owner_email = session.value?.user?.email
    }
    if (id && originalSelection) {
      if (form.profile === originalSelection.profile) delete body.profile
      if (form.template === originalSelection.template) delete body.template
    }
    return body
  }
  async function save() {
    if (!canSave.value) return
    if (!form.prompt.trim()) {
      fieldErrors.prompt = t('validation.required')
      push(t('validation.failed'))
      return
    }
    for (const field of ['profile', 'template'] as const) {
      if (!form[field]) fieldErrors[field] = t(`validation.${field}`)
    }
    // Saving waits for an exact check of the selected template: the server rejects inactive and missing ones.
    const state = template.state.value
    if (form.template && state !== 'active') fieldErrors.template = t(state === 'loading' ? 'template.wait' : `template.state.${state}`)
    const profileState = profile.state.value
    if (form.profile && profileState !== 'active') fieldErrors.profile = t(profileState === 'loading' ? 'profile.wait' : `profile.state.${profileState}`)
    if (!form.profile || !form.template || state !== 'active' || profileState !== 'active') { push(t('validation.failed')); return }
    const body = payload()
    const serialized = JSON.stringify(body)
    await action.run(
      async (signal) => {
        if (!attempt || attempt.body !== serialized) attempt = { key: crypto.randomUUID(), body: serialized }
        const task = id
          ? await write('patch', '/api/v1/schedules/{id}', { signal, path: { id }, body })
          : await write('post', '/api/v1/schedules', { signal, body, idempotencyKey: attempt.key })
        if (!signal.aborted) await router.push(`/schedules/${task.id}`)
      },
      {
        failure: 'common.saveFailed',
        // A field edited while the request ran must not be marked for the value it no longer holds.
        onError: async (cause) => {
          if (isScheduleForbidden(cause)) {
            const refreshed = await refreshAuth()
            if (controller.signal.aborted) return undefined
            if (id || refreshed && !session.value?.write_access) {
              canSave.value = false
              await router.replace(id ? `/schedules/${id}` : '/schedules')
            } else if (refreshed && !canManageAll.value) {
              form.owner_email = session.value?.user?.email ?? ''
            }
            return t('schedule.forbidden')
          }
          return JSON.stringify(payload()) === serialized && applyProblem(cause) ? t('validation.failed') : undefined
        },
      },
    )
  }
  onMounted(load)
  onUnmounted(() => {
    controller.abort()
    previewController?.abort()
  })
  return {
    id,
    canManageAll,
    canSave,
    catalogs,
    template,
    profile,
    storedServices,
    form,
    fieldErrors,
    error,
    loading,
    load,
    save,
    busy: action.busy,
    preview,
    times,
    previewBusy,
    invalidatePreview,
  }
}
