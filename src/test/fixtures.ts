import { ProfileHarness, TemplateHarnesses, SettingsBrowser_auth, type Profiles, type Profile, type Settings, type Template, type Templates, type Services, SessionMode, Status, OccurrenceState, OccurrenceTrigger, type Schedule, type Occurrence } from '../api/generated'
export const taskID = '11111111-1111-4111-8111-111111111111'
export const occurrenceID = '22222222-2222-4222-8222-222222222222'
export const timestamp = '2026-10-01T10:00:00Z'
export function schedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: taskID,
    url: null,
    can_edit: true,
    name: 'Daily report',
    prompt: 'Summarize incidents',
    cron: '0 9 * * *',
    timezone: 'Europe/Moscow',
    status: Status.active,
    model: null,
    profile: 'default',
    template: 'fixture',
    session_mode: SessionMode.reuse,
    owner_email: 'alice@example.com',
    services: ['gitlab-registry'],
    created_at: timestamp,
    updated_at: timestamp,
    next_run_at: timestamp,
    deleted_at: null,
    last_occurrence: null,
    ...overrides,
  }
}
export function occurrence(overrides: Partial<Occurrence> = {}): Occurrence {
  return {
    id: occurrenceID,
    schedule_id: taskID,
    trigger: OccurrenceTrigger.scheduled,
    scheduled_at: timestamp,
    state: OccurrenceState.accepted,
    created_at: timestamp,
    updated_at: timestamp,
    session_id: taskID,
    run_id: occurrenceID,
    run_status: 'completed',
    observed_at: timestamp,
    execution_started_at: timestamp,
    finished_at: timestamp,
    run_error_code: null,
    sync_error_code: null,
    error_code: null,
    attempts: 1,
    next_attempt_at: null,
    ...overrides,
  }
}

export function profile(overrides: Partial<Profile> = {}): Profile {
  return { id: '55555555-5555-4555-8555-555555555555', name: 'default', description: 'General agent', harness: ProfileHarness.codex, model: 'default-model', codex: {}, instructions: '', is_default: true, active: true, account_id: '66666666-6666-4666-8666-666666666666', account_name: 'Fixture account', account_active: true, available: true, ...overrides }
}
export function profiles(): Profiles {
  return { items: [profile(), profile({ id: '77777777-7777-4777-8777-777777777777', name: 'research', harness: ProfileHarness.opencode, description: 'Search and compare sources', model: 'research-model', is_default: false })], next_cursor: null, prev_cursor: null }
}
export function profilePage(url: string, items = profiles().items): Profiles {
  const q = new URL(url, 'http://localhost').searchParams
  return { items: items.filter(p => (!q.has('name') || p.name === q.get('name')) && (!q.has('name_contains') || p.name.toLowerCase().includes(q.get('name_contains')!.toLowerCase())) && (!q.has('active') || String(p.active) === q.get('active')) && (!q.has('available') || String(p.available) === q.get('available'))), next_cursor: null, prev_cursor: null }
}
export function template(overrides: Partial<Template> = {}): Template {
  const name = overrides.name ?? 'fixture'
  const [templateName, tag = null] = name.split(':')
  return { id: '33333333-3333-4333-8333-333333333333', name, template_name: templateName, tag, harnesses: [TemplateHarnesses.codex], description: 'Standard tools', active: true, is_default: name === 'fixture', ...overrides }
}
export function templates(): Templates {
  return { items: [
    template(),
    template({ id: '44444444-4444-4444-8444-444444444444', name: 'reports:v2', harnesses: [TemplateHarnesses.codex, TemplateHarnesses.opencode], description: 'Tools for reports' }),
  ], next_cursor: null, prev_cursor: null }
}
export function settings(overrides: Partial<Settings> = {}): Settings {
  return { browser_auth: SettingsBrowser_auth.anonymous, default_template: 'fixture', default_profile: 'default', ...overrides }
}
/** Answers a template catalog request like Space: exact `name`, `harness`, `active` and `name_contains` filters over `items`. */
export function templatePage(url: string, items = templates().items): Templates {
  const query = new URL(url, 'http://localhost').searchParams
  const name = query.get('name'), contains = query.get('name_contains')?.toLowerCase(), active = query.get('active')
  return {
    items: items.filter((item) => (!query.has('harness') || item.harnesses.some(h => h === query.get('harness'))) && (name === null || item.name === name) && (contains === undefined || item.name.toLowerCase().includes(contains)) && (active === null || String(item.active) === active)),
    next_cursor: null, prev_cursor: null,
  }
}

export function services(): Services {
  return { next_cursor: null, prev_cursor: null, items: [
    { id: '99999999-9999-4999-8999-999999999999', code: 'gitlab-registry', name: 'GitLab Registry', description: 'Pull container images', env_names: ['GITLAB_REGISTRY_HOST', 'GITLAB_REGISTRY_TOKEN'] },
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', code: 'orpheus-space', name: 'Orpheus Space', description: 'Manage scheduled tasks', env_names: ['ORPHEUS_SPACE_API_KEY', 'ORPHEUS_SPACE_HOST'] },
  ] }
}
