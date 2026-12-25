import { expect, test } from '@playwright/test'
import { profilePage, profile, profiles, settings, template, templates, templatePage, services, schedule, occurrence, taskID, occurrenceID, timestamp } from '../src/test/fixtures'
import { OccurrenceState, OccurrenceTrigger, Status } from '../src/api/generated'

test('new schedule uses the signed-in email and handles an empty service catalog', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session')) return route.fulfill({ json: {
      mode: 'saml', authenticated: true, read_access: true, write_access: true, can_manage_all: true,
      user: { subject: 'operator', display_name: 'Operator', email: 'operator@example.com' }, expires_at: timestamp,
    } })
    if (path.endsWith('/profiles')) return route.fulfill({ json: profilePage(route.request().url()) })
    if (path.endsWith('/schedules/settings')) return route.fulfill({ json: settings() })
    if (path.endsWith('/templates')) return route.fulfill({ json: templatePage(route.request().url()) })
    if (path.endsWith('/services')) return route.fulfill({ json: { items: [], next_cursor: null, prev_cursor: null } })
    return route.fulfill({ json: schedule() })
  })
  await page.goto('/schedules/new')
  const owner = page.getByRole('textbox', { name: /^Owner email/ })
  await expect(owner).toHaveValue('operator@example.com')
  await expect(page.getByRole('group', { name: 'Services', exact: true })).toContainText('No services configured')
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await owner.fill('')
  await expect(owner).toHaveValue('')
  await page.screenshot({ path: 'test-results/new-schedule-email.png', fullPage: true })
  await page.goto(`/schedules/${taskID}/edit`)
  await expect(owner).toHaveValue('alice@example.com')
})

test('list, editing, history and automatic result work in both themes', async ({ page }) => {
  let task = schedule(),
    resultCalls = 0
  await page.addInitScript(() => {
    localStorage.setItem('orpheus_locale', 'en')
    localStorage.setItem('orpheus_timezone', 'UTC')
  })
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname
    if (path === '/api/v1/auth/session')
      return route.fulfill({
        json: { mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null },
      })
    if (path.endsWith('/profiles')) return route.fulfill({ json: profilePage(route.request().url()) })
    if (path.endsWith('/schedules/settings')) return route.fulfill({ json: settings() })
    if (path.endsWith('/templates')) return route.fulfill({ json: templatePage(route.request().url()) })
    if (path.endsWith('/services')) return route.fulfill({ json: services() })
    if (path.endsWith('/preview'))
      return route.fulfill({
        json: { times: Array.from({ length: 5 }, (_, i) => new Date(Date.parse(timestamp) + i * 86400000).toISOString()) },
      })
    if (path.endsWith('/result')) {
      resultCalls++
      return route.fulfill({
        json: {
          run_status: 'completed',
          fetched_at: timestamp,
          final_message: { id: occurrenceID, text: '**Complete**\n\n![remote](https://external.test/pixel.png)', created_at: timestamp },
          error: null,
        },
      })
    }
    if (path.endsWith('/occurrences')) return route.fulfill({ json: { items: [occurrence()], next_cursor: null } })
    if (path.endsWith('/' + occurrenceID)) return route.fulfill({ json: occurrence() })
    if (path === '/api/v1/schedules') return route.fulfill({ json: { items: [task], next_cursor: null } })
    if (request.method() === 'PATCH') {
      task = { ...task, ...request.postDataJSON() }
      return route.fulfill({ json: task })
    }
    return route.fulfill({ json: task })
  })
  await page.goto('/schedules')
  await expect(page.getByRole('heading', { name: 'Schedules', exact: true })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Navigation' })).toContainText('Skills, soon')
  await expect(page.getByRole('navigation', { name: 'Navigation' }).getByRole('link')).toHaveCount(1)
  await expect(page.getByRole('cell', { name: 'No runs yet' })).toBeVisible()
  const taskRow = page.locator('tbody tr').first()
  await expect(taskRow).toHaveCSS('cursor', 'pointer')
  await expect(taskRow.getByRole('button')).toHaveCount(0)
  await expect(taskRow.getByRole('cell', { name: 'Active', exact: true })).toBeVisible()
  await taskRow.locator('td').nth(1).click()
  await expect(page).toHaveURL(`/schedules/${taskID}`)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.goBack()
  await page.getByRole('link', { name: 'Daily report' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`/schedules/${taskID}`)
  await page.getByRole('link', { name: 'Edit schedule' }).click()
  await expect(page.getByRole('button', { name: 'Time zone', exact: true })).toContainText('Europe/Moscow')
  await expect(page.getByRole('combobox', { name: 'Repeat', exact: true })).toHaveValue('daily')
  await expect(page.getByText('At 09:00', { exact: true })).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Updated report')
  await page.getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('weekdays')
  await expect(page.getByText('At 09:00, Monday through Friday', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Preview next runs' }).click()
  await expect(page.getByText('Times in Europe/Moscow')).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Updated report' })).toBeVisible()
  expect(task.cron).toBe('0 9 * * 1-5')
  expect(resultCalls).toBe(0)
  await expect(page.getByRole('cell', { name: 'Completed' })).toBeVisible()
  await page.locator('tbody button').click()
  await expect(page.getByRole('heading', { name: 'Run details' })).toBeVisible()
  await expect(page.getByText('Complete', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Load|Refresh) result$/ })).toHaveCount(0)
  expect(resultCalls).toBe(1)
  await expect(page.locator('.prose-output img')).toHaveCount(0)
  await page.getByRole('button', { name: 'Theme', exact: true }).click()
  await page.getByRole('option', { name: 'Dark', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.screenshot({ path: 'test-results/schedule-dark.png', fullPage: true })
  await page.getByRole('button', { name: 'Theme', exact: true }).click()
  await page.getByRole('option', { name: 'Light', exact: true }).click()
  await page.screenshot({ path: 'test-results/schedule-light.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/schedules/${taskID}/edit`)
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/editor-mobile.png', fullPage: true })
})

for (const locale of ['en', 'ru'] as const) {
  test(`manual run on pause reuses an uncertain request and appears in history (${locale})`, async ({ page }) => {
    await page.clock.install()
    await page.addInitScript((language) => localStorage.setItem('orpheus_locale', language), locale)
    if (locale === 'ru') await page.setViewportSize({ width: 390, height: 844 })
    const task = schedule({ status: Status.paused, next_run_at: null })
    const manual = occurrence({ trigger: OccurrenceTrigger.manual, state: OccurrenceState.pending, run_id: null, session_id: null, run_status: null, observed_at: null, execution_started_at: null, finished_at: null, attempts: 0 })
    const keys: string[] = []
    let accepted = false
    await page.route('**/api/v1/**', (route) => {
      const req = route.request(), path = new URL(req.url()).pathname
      if (path.endsWith('/auth/session')) return route.fulfill({ json: { mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null } })
      if (path.endsWith('/profiles')) return route.fulfill({ json: profilePage(route.request().url()) })
      if (path.endsWith('/templates')) return route.fulfill({ json: templatePage(req.url()) })
      if (path.endsWith('/services')) return route.fulfill({ json: services() })
      if (path.endsWith('/run')) {
        expect(req.method()).toBe('POST')
        expect(req.postData()).toBeNull()
        keys.push(req.headers()['idempotency-key']!)
        if (keys.length === 1) return route.abort('failed')
        if (accepted) return route.fulfill({ status: 409, json: { error: { code: 'schedule_busy' } } })
        accepted = true
        return route.fulfill({ status: 202, json: manual })
      }
      if (path.endsWith('/occurrences')) return route.fulfill({ json: { items: accepted ? [manual] : [], next_cursor: null } })
      if (path.endsWith(`/${occurrenceID}`)) return route.fulfill({ json: manual })
      return route.fulfill({ json: task })
    })
    await page.goto(`/schedules/${taskID}`)
    const run = page.getByRole('button', { name: locale === 'en' ? 'Run now' : 'Запустить сейчас', exact: true })
    await run.click()
    await expect(page.getByText(locale === 'en' ? /Could not confirm the run/ : /Не удалось подтвердить запуск/)).toBeVisible()
    await run.click()
    await expect(page.getByText(locale === 'en' ? 'Run accepted' : 'Запуск принят', { exact: true })).toBeVisible()
    expect(keys[0]).toBe(keys[1])
    await expect(page.getByRole('button', { name: locale === 'en' ? 'Resume' : 'Продолжить', exact: true })).toBeVisible()
    await page.clock.fastForward(6000)
    await expect(page.locator('tbody').getByText(locale === 'en' ? 'Manual' : 'Вручную', { exact: true })).toBeVisible()
    await run.click()
    await expect(page.getByText(locale === 'en' ? 'The previous run has not finished yet.' : 'Предыдущий запуск ещё не завершён.', { exact: true })).toBeVisible()
    expect(keys[2]).not.toBe(keys[1])
    await page.locator('tbody button').click()
    await expect(page.getByText(locale === 'en' ? 'Manual run requested' : 'Ручной запуск запрошен', { exact: true })).toBeVisible()
    await page.screenshot({ path: `test-results/manual-run-${locale}.png`, fullPage: true })
  })
}

test('filters repeat owner emails, retain them across cursor pages and clear cursor on changes', async ({ page }) => {
  let lastQuery = new URLSearchParams()
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/v1/schedules') lastQuery = url.searchParams
    return route.fulfill({
      json: url.pathname.endsWith('/auth/session')
        ? { mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null }
        : { items: [], next_cursor: url.searchParams.has('cursor') ? null : 'opaque' },
    })
  })
  await page.goto('/schedules')
  await expect(page.getByRole('combobox', { name: 'Status', exact: true })).toHaveValue('active')
  await expect.poll(() => lastQuery.get('status')).toBe('active')
  await page.getByLabel('Owner emails, separated by commas').fill('alice@example.com, bob@example.com')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.getAll('owner_email')).toEqual(['alice@example.com', 'bob@example.com'])
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('cursor')).toBe('opaque')
  await page.goBack()
  await expect(page.getByLabel('Owner emails, separated by commas')).toHaveValue('alice@example.com, bob@example.com')
  await page.getByLabel('Shared only').check()
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('unowned')).toBe('true')
  expect(new URL(page.url()).searchParams.has('owner_email')).toBe(false)
  expect(new URL(page.url()).searchParams.has('cursor')).toBe(false)
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('all')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('status')).toBe('all')
  await expect.poll(() => lastQuery.has('status')).toBe(false)
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Status', exact: true })).toHaveValue('all')
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('paused')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect.poll(() => lastQuery.get('status')).toBe('paused')
  expect(lastQuery.get('unowned')).toBe('true')
})

test('schedule prompts render Markdown and front matter while preserving the editable source', async ({ page }) => {
  const prompt = [
    '---', 'source: monitoring', 'channel: "dev-errors"', '---',
    '## Monitoring rules', '', '**Only new incidents.** See [dashboard](https://example.test/dashboard).', '',
    '- Read the logs', '- Compare recent events', '',
    '1. Check the channel', '2. Publish the result', '',
    '> Keep the report concise.', '',
    '| Service | Status |', '| --- | --- |', '| API | Ready |', '',
    '```bash', 'echo "ready"', '```', '',
    '![remote preview](https://example.test/pixel.png)', '',
    '<img src="https://example.test/unsafe.png" onerror="alert(1)">',
  ].join('\n')
  let task = schedule({ prompt })
  const remoteRequests: string[] = []
  page.on('request', (request) => { if (request.url().startsWith('https://example.test/')) remoteRequests.push(request.url()) })
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session')) return route.fulfill({ json: {
      mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null,
    } })
    if (path.endsWith('/profiles')) return route.fulfill({ json: profilePage(route.request().url()) })
    if (path.endsWith('/schedules/settings')) return route.fulfill({ json: settings() })
    if (path.endsWith('/templates')) return route.fulfill({ json: templatePage(route.request().url()) })
    if (path.endsWith('/services')) return route.fulfill({ json: services() })
    if (path.endsWith('/occurrences')) return route.fulfill({ json: { items: [], next_cursor: null } })
    if (route.request().method() === 'PATCH') task = { ...task, ...route.request().postDataJSON() }
    return route.fulfill({ json: task })
  })
  await page.goto(`/schedules/${taskID}`)
  await expect(page.locator('.frontmatter .hljs-attr').first()).toHaveText('source:')
  await expect(page.locator('.frontmatter')).toContainText('channel: "dev-errors"')
  const body = page.locator('.prose-output')
  await expect(body.getByRole('heading', { name: 'Monitoring rules' })).toBeVisible()
  await expect(body.locator('strong')).toHaveText('Only new incidents.')
  await expect(body.locator('ul li')).toHaveCount(2)
  await expect(body.locator('ol li')).toHaveCount(2)
  await expect(body.locator('blockquote')).toContainText('Keep the report concise.')
  await expect(body.getByRole('cell', { name: 'Ready' })).toBeVisible()
  await expect(body.locator('pre code .hljs-built_in')).toHaveText('echo')
  await expect(body.getByRole('link', { name: 'dashboard' })).toHaveAttribute('href', 'https://example.test/dashboard')
  await expect(body.getByRole('link', { name: 'remote preview' })).toBeVisible()
  await expect(body.locator('img')).toHaveCount(0)
  expect(remoteRequests).toEqual([])
  for (const theme of ['Light', 'Dark']) {
    await page.getByRole('button', { name: 'Theme', exact: true }).click()
    await page.getByRole('option', { name: theme, exact: true }).click()
    await page.screenshot({ path: `test-results/prompt-${theme.toLowerCase()}.png`, fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(body.getByRole('heading', { name: 'Monitoring rules' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: 'test-results/prompt-mobile.png', fullPage: true })
  await page.getByRole('link', { name: 'Edit schedule' }).click()
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveText(prompt, { useInnerText: true })
  const input = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await expect(input.locator('.md-heading').filter({ hasText: 'Monitoring rules' })).toContainText('Monitoring rules')
  await expect(input.locator('.md-property').first()).toHaveText('source')
  await input.press('ControlOrMeta+End')
  await input.press('Enter')
  await input.pressSequentially('**Новая строка**')
  await expect(input).toContainText('**Новая строка**')
  await input.press('ControlOrMeta+z')
  await expect(input).not.toContainText('Новая строка')
  await input.press('ControlOrMeta+Shift+z')
  await expect(input).toContainText('**Новая строка**')
  await input.press('Tab')
  await expect(page.getByRole('textbox', { name: /^Owner email/ })).toBeFocused()
  await input.press('ControlOrMeta+Home')
  await input.press('Tab')
  await page.setViewportSize({ width: 1280, height: 900 })
  for (const theme of ['Light', 'Dark']) {
    await page.getByRole('button', { name: 'Theme', exact: true }).click()
    await page.getByRole('option', { name: theme, exact: true }).click()
    await page.screenshot({ path: `test-results/markdown-editor-${theme.toLowerCase()}.png`, fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: 'test-results/markdown-editor-mobile.png', fullPage: true })
  await input.fill('')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('alert')).toContainText('Required.')
  expect(task.prompt).toBe(prompt)
  await input.fill('Updated plain text')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.prose-output')).toHaveText('Updated plain text')
  await expect(page.locator('.frontmatter')).toHaveCount(0)
})

test('readable schedules, aligned list data and clickable history rows', async ({ page }) => {
  const run = occurrence({ scheduled_at: '2026-10-02T13:00:00Z', observed_at: '2026-10-02T13:07:00Z', execution_started_at: '2026-10-02T13:00:00Z', finished_at: '2026-10-02T13:07:00Z' })
  const task = schedule({
    name: 'Мониторинг всплесков HTTP 500 ядра', owner_email: 'operator@example.com',
    cron: '*/30 * * * *', services: [], next_run_at: '2026-10-02T14:00:00Z', last_occurrence: run,
    prompt: '## Мониторинг ошибок\n\nКаждые 30 минут проверяй production-ошибки и сообщай только о новых существенных всплесках.\n\n- Сравни события с обычным фоном.\n- Проверь, что об ошибке ещё не сообщали.',
  })
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.addInitScript(() => {
    localStorage.setItem('orpheus_locale', 'ru')
    localStorage.setItem('orpheus_timezone', 'Europe/Moscow')
    localStorage.setItem('orpheus_theme', 'light')
  })
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session')) return route.fulfill({ json: {
      mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null,
    } })
    if (path.endsWith('/profiles')) return route.fulfill({ json: profilePage(route.request().url()) })
    if (path.endsWith('/schedules/settings')) return route.fulfill({ json: settings() })
    if (path.endsWith('/templates')) return route.fulfill({ json: templatePage(route.request().url()) })
    if (path.endsWith('/services')) return route.fulfill({ json: services() })
    if (path.endsWith('/result')) return route.fulfill({ json: {
      run_status: 'completed', fetched_at: timestamp,
      final_message: { id: occurrenceID, text: '**Проверка завершена.** Новых существенных всплесков нет.', created_at: timestamp }, error: null,
    } })
    if (path.endsWith('/occurrences')) return route.fulfill({ json: { items: [run], next_cursor: null } })
    if (path.endsWith('/' + occurrenceID)) return route.fulfill({ json: run })
    if (path === '/api/v1/schedules') return route.fulfill({ json: { items: [task], next_cursor: null } })
    return route.fulfill({ json: task })
  })
  await page.goto('/schedules')
  await expect(page.getByRole('columnheader', { name: 'Расписание', exact: true })).toBeVisible()
  const sentence = page.locator('span[title]').filter({ hasText: /^Каждые 30 минут$/ })
  await expect(sentence).toHaveAttribute('title', task.cron)
  const cells = page.locator('tbody tr').first().locator('td')
  await expect(cells.nth(5)).not.toContainText(task.cron)
  const status = cells.nth(3).locator('.inline-flex')
  const time = cells.nth(3).locator('time')
  const statusBox = (await status.boundingBox())!, timeBox = (await time.boundingBox())!
  expect(Math.abs(statusBox.y + statusBox.height - timeBox.y - timeBox.height)).toBeLessThan(1)
  expect(await cells.nth(4).evaluate((el) => getComputedStyle(el).fontSize)).toBe(await time.evaluate((el) => getComputedStyle(el).fontSize))
  await page.screenshot({ path: 'test-results/schedule-list-ru.png', fullPage: true, animations: 'disabled' })
  await page.getByRole('link', { name: task.name }).click()
  await expect(page.getByRole('heading', { name: task.name, exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'История запусков', exact: true })).toBeVisible()
  await expect(sentence).toHaveAttribute('title', task.cron)
  await page.screenshot({ path: 'test-results/schedule-card-ru.png', fullPage: true, animations: 'disabled' })
  const row = page.locator('tbody tr').first()
  await expect(row).toHaveCSS('cursor', 'pointer')
  // A cell away from the date opens the same card; the date button stays keyboard-accessible.
  await row.locator('td').nth(2).click()
  await expect(page.getByText('Проверка завершена.', { exact: true })).toBeVisible()
  await page.getByRole('heading', { name: 'Данные запуска', exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/schedule-history-ru.png', fullPage: true, animations: 'disabled' })
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  const date = row.getByRole('button')
  await date.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Данные запуска', exact: true })).toBeVisible()
  await page.goto(`/schedules/${taskID}/edit`)
  await expect(sentence).toHaveAttribute('title', task.cron)
  await expect(page.locator('form')).not.toContainText(task.cron)
  await expect(page.getByRole('textbox', { name: 'Задание агенту', exact: true })).toContainText('Мониторинг ошибок')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/schedule-editor-ru.png', fullPage: true, animations: 'disabled' })
})

test('catalog choices support descriptions, keyboard search and preserved offline editing', async ({ page }) => {
  let task = schedule(), offline = false, templatesOffline = false, removed = false, retired = false
  const patches: Record<string, unknown>[] = []
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null } })
    if (path.endsWith('/schedules/settings')) return route.fulfill({ json: settings() })
    if (path.endsWith('/templates')) {
      if (templatesOffline) return route.fulfill({ status: 503, json: { error: { code: 'core_unavailable' } } })
      const { items } = templates()
      items[1].active = !retired
      return route.fulfill({ json: templatePage(route.request().url(), items) })
    }
    if (path.endsWith('/profiles')) {
      if (offline) return route.fulfill({ status: 503, json: { error: { code: 'core_unavailable' } } })
      const data = profiles()
      if (removed) data.items = data.items.filter((item) => item.is_default)
      return route.fulfill({ json: profilePage(route.request().url(), data.items) })
    }
    if (path.endsWith('/services')) return route.fulfill(offline ? { status: 503, json: { error: { code: 'core_unavailable' } } } : { json: services() })
    if (path.endsWith('/occurrences')) return route.fulfill({ json: { items: [], next_cursor: null } })
    if (route.request().method() === 'POST' || route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON()
      patches.push(body)
      task = { ...task, ...body }
      return route.fulfill({ json: task })
    }
    return route.fulfill({ json: task })
  })
  await page.clock.install()
  await page.goto('/schedules/new')
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toHaveText('default')
  await expect(page.getByRole('button', { name: 'Sandbox template', exact: true })).toHaveText('fixture')
  await page.getByLabel('Name', { exact: true }).fill('Selected execution')
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Do the work')
  await expect(page.getByLabel('Model (optional)', { exact: true })).toHaveAttribute('placeholder', 'From the profile: default-model')
  await expect(page.getByLabel('Model (optional)', { exact: true })).toHaveValue('')
  await page.getByLabel('Model (optional)', { exact: true }).fill('explicit-model')
  await page.getByRole('button', { name: 'Profile', exact: true }).click()
  await expect(page.getByRole('option', { name: /default/ })).toContainText('Default')
  offline = true
  await page.clock.fastForward(30_000)
  await expect(page.getByText('Reconnecting…')).toBeVisible()
  await expect(page.getByRole('listbox', { name: 'Profile', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeEnabled()
  offline = false
  await page.getByRole('searchbox', { name: 'Search', exact: true }).fill('research')
  await page.clock.fastForward(300)
  await expect(page.getByRole('option', { name: /research/ })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toHaveText('research')
  await expect(page.getByText('Search and compare sources', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Model (optional)', { exact: true })).toHaveValue('explicit-model')
  await expect(page.getByLabel('Model (optional)', { exact: true })).toHaveAttribute('placeholder', 'From the profile: research-model')
  offline = false
  await page.getByRole('button', { name: 'Sandbox template', exact: true }).click()
  await page.screenshot({ path: 'test-results/catalog-form-light.png', fullPage: true })
  await page.getByRole('option', { name: /reports:v2/ }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Selected execution' })).toBeVisible()
  expect(patches[0]).toMatchObject({ profile: 'research', template: 'reports:v2', model: 'explicit-model' })
  await page.getByRole('button', { name: 'research', exact: true }).focus()
  await expect(page.getByRole('tooltip')).toHaveText('Search and compare sources')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.getByRole('button', { name: 'reports:v2', exact: true }).focus()
  await expect(page.getByRole('tooltip')).toHaveText('Tools for reports')
  await page.keyboard.press('Escape')
  removed = true
  retired = true
  await page.getByRole('link', { name: 'Edit schedule' }).click()
  await expect(page.getByText('This profile is no longer registered.', { exact: false })).toHaveCount(1)
  await expect(page.getByText('Inactive', { exact: true })).toBeVisible()
  await expect(page.getByText('Choose an active template to save changes.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sandbox template', exact: true })).toHaveText('reports:v2')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Choose an active template to save changes.' })).toBeVisible()
  expect(patches).toHaveLength(1)
  await page.getByRole('button', { name: 'Theme', exact: true }).click()
  await page.getByRole('option', { name: 'Dark', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Sandbox template', exact: true }).click()
  await expect(page.getByRole('option', { name: /reports:v2/ })).toBeDisabled()
  await expect(page.getByRole('option', { name: /reports:v2/ })).toContainText('Inactive')
  await expect(page.getByText('Choose an available profile first.')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Profile', exact: true }).click()
  await expect(page.getByRole('option', { name: /research/ })).toBeDisabled()
  await page.screenshot({ path: 'test-results/catalog-form-mobile-dark.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('option', { name: /default/ }).click()
  await page.getByRole('button', { name: 'Sandbox template', exact: true }).click()
  await expect(page.getByRole('option', { name: /fixture/ })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search', exact: true }).press('ArrowDown')
  await expect(page.getByRole('option', { name: /fixture/ })).toBeFocused()
  await page.screenshot({ path: 'test-results/template-inactive-mobile-dark.png', fullPage: true })
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Sandbox template', exact: true })).toHaveText('fixture')
  retired = false
  offline = true
  await page.reload()
  await expect(page.getByText('Reconnecting…')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toHaveText('research')
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeEnabled()
  await page.getByLabel('Name', { exact: true }).fill('Edited offline')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Could not check the profile.' })).toBeVisible()
  expect(patches).toHaveLength(1)
  expect(page.url()).toContain('/edit')
  offline = false
  removed = false
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(page.getByLabel('Model (optional)', { exact: true })).toHaveAttribute('placeholder', 'From the profile: research-model')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Edited offline' })).toBeVisible()
  expect(patches.at(-1)).not.toHaveProperty('profile')
  expect(patches.at(-1)).not.toHaveProperty('template')
  templatesOffline = true
  await page.getByRole('link', { name: 'Edit schedule' }).click()
  await expect(page.getByText('Could not check the template. You can save once Orpheus responds.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sandbox template', exact: true })).toHaveText('reports:v2')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Could not check the template.' })).toBeVisible()
  expect(patches).toHaveLength(2)
})

test('template choices load more pages, search the whole catalog and keep the default outside the first page', async ({ page }) => {
  const names = Array.from({ length: 60 }, (_, index) => `tpl-${String(index).padStart(2, '0')}`)
  const catalog = [...names.map((name, index) => template({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, name, description: null, is_default: false })),
    template({ id: '55555555-5555-4555-8555-555555555555', name: 'zz-default', description: 'Configured default', is_default: true })]
  const requests: URLSearchParams[] = []
  let failMore = false
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null } })
    if (path.endsWith('/schedules/settings')) return route.fulfill({ json: settings({ default_template: 'zz-default' }) })
    if (path.endsWith('/templates')) {
      requests.push(url.searchParams)
      const matching = templatePage(route.request().url(), catalog).items
      const cursor = Number(url.searchParams.get('cursor') ?? 0)
      if (cursor && failMore) return route.fulfill({ status: 503, json: { error: { code: 'core_unavailable' } } })
      const next = cursor + 25 < matching.length ? String(cursor + 25) : null
      return route.fulfill({ json: { items: matching.slice(cursor, cursor + 25), next_cursor: next, prev_cursor: null } })
    }
    if (path.endsWith('/profiles')) return route.fulfill({ json: profilePage(route.request().url()) })
    if (path.endsWith('/services')) return route.fulfill({ json: services() })
    return route.fulfill({ json: schedule() })
  })
  await page.goto('/schedules/new')
  const field = page.getByRole('button', { name: 'Sandbox template', exact: true })
  await expect(field).toHaveText('zz-default')
  await expect(page.getByText('Configured default', { exact: true })).toBeVisible()
  expect(requests.some((query) => query.get('name') === 'zz-default' && !query.has('active'))).toBe(true)
  await field.click()
  const list = page.getByRole('listbox', { name: 'Sandbox template', exact: true })
  await expect(list.getByRole('option')).toHaveCount(26)
  await expect(list.getByRole('option').first()).toContainText('zz-default')
  // Tab reaches the load-more button; bringing it into view means the reader is at the bottom, so the next page loads.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Show more', exact: true })).toBeFocused()
  await expect(list.getByRole('option')).toHaveCount(51)
  failMore = true
  await page.keyboard.press('Enter')
  await expect(page.getByText('Could not load more templates. Try again.', { exact: true })).toBeVisible()
  await expect(list.getByRole('option')).toHaveCount(51)
  failMore = false
  await page.getByRole('button', { name: 'Show more', exact: true }).click()
  await expect(list.getByRole('option')).toHaveCount(61)
  await expect(page.getByRole('button', { name: 'Show more', exact: true })).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Search', exact: true }).fill('TPL-5')
  // Ten matches (tpl-50 … tpl-59) plus the pinned current template, which never matches the search.
  await expect(list.getByRole('option')).toHaveCount(11)
  const search = requests.at(-1)!
  expect(search.get('name_contains')).toBe('TPL-5')
  expect(search.get('active')).toBe('true')
  expect(search.has('cursor')).toBe(false)
  await page.screenshot({ path: 'test-results/template-search-light.png', fullPage: true })
  await list.getByRole('option', { name: 'tpl-57' }).click()
  await expect(field).toHaveText('tpl-57')
})

test('profile choices load more pages, search the whole catalog and keep the default outside the first page', async ({ page }) => {
  const names = Array.from({ length: 60 }, (_, index) => `prf-${String(index).padStart(2, '0')}`)
  const catalog = [...names.map((name, index) => profile({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, name, description: null, is_default: false })),
    profile({ id: '55555555-5555-4555-8555-555555555555', name: 'zz-default', description: 'Configured default', is_default: true })]
  const requests: URLSearchParams[] = []
  let failMore = false
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { mode: 'anonymous', authenticated: false, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null } })
    if (path.endsWith('/schedules/settings')) return route.fulfill({ json: settings({ default_profile: 'zz-default' }) })
    if (path.endsWith('/profiles')) {
      requests.push(url.searchParams)
      const matching = profilePage(route.request().url(), catalog).items
      const cursor = Number(url.searchParams.get('cursor') ?? 0)
      if (cursor && failMore) return route.fulfill({ status: 503, json: { error: { code: 'core_unavailable' } } })
      const next = cursor + 25 < matching.length ? String(cursor + 25) : null
      return route.fulfill({ json: { items: matching.slice(cursor, cursor + 25), next_cursor: next, prev_cursor: null } })
    }
    if (path.endsWith('/templates')) return route.fulfill({ json: templatePage(route.request().url()) })
    if (path.endsWith('/services')) return route.fulfill({ json: services() })
    return route.fulfill({ json: schedule() })
  })
  await page.goto('/schedules/new')
  const field = page.getByRole('button', { name: 'Profile', exact: true })
  await expect(field).toHaveText('zz-default')
  await expect(page.getByText('Configured default', { exact: true })).toBeVisible()
  expect(requests.some((query) => query.get('name') === 'zz-default' && !query.has('available'))).toBe(true)
  await field.click()
  const list = page.getByRole('listbox', { name: 'Profile', exact: true })
  await expect(list.getByRole('option')).toHaveCount(26)
  await expect(list.getByRole('option').first()).toContainText('zz-default')
  // Tab reaches the load-more button; bringing it into view means the reader is at the bottom, so the next page loads.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Show more', exact: true })).toBeFocused()
  await expect(list.getByRole('option')).toHaveCount(51)
  failMore = true
  await page.keyboard.press('Enter')
  await expect(page.getByText('Could not load more profiles. Try again.', { exact: true })).toBeVisible()
  await expect(list.getByRole('option')).toHaveCount(51)
  failMore = false
  await page.getByRole('button', { name: 'Show more', exact: true }).click()
  await expect(list.getByRole('option')).toHaveCount(61)
  await expect(page.getByRole('button', { name: 'Show more', exact: true })).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Search', exact: true }).fill('PRF-5')
  // Ten matches (prf-50 … prf-59) plus the pinned current template, which never matches the search.
  await expect(list.getByRole('option')).toHaveCount(11)
  const search = requests.at(-1)!
  expect(search.get('name_contains')).toBe('PRF-5')
  expect(search.get('available')).toBe('true')
  expect(search.has('cursor')).toBe(false)
  await page.screenshot({ path: 'test-results/profile-search-light.png', fullPage: true })
  await list.getByRole('option', { name: 'prf-57' }).click()
  await expect(field).toHaveText('prf-57')
})
