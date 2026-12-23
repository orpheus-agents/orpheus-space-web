import { expect, test } from '@playwright/test'
import { profilePage, settings, templatePage, services, schedule, taskID } from '../src/test/fixtures'

for (const locale of ['en', 'ru']) for (const theme of ['light', 'dark']) {
  test(`service selection and card details in ${locale} ${theme}`, async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    let task = schedule()
    let failAppend = true
    let finishLookup!: () => void
    const held = new Promise<void>(resolve => { finishLookup = resolve })
    let written: Record<string, unknown> | undefined
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('orpheus_locale', locale)
      localStorage.setItem('orpheus_theme', theme)
    }, { locale, theme })
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path.endsWith('/auth/session')) return route.fulfill({ json: { mode: 'saml', authenticated: true, read_access: true, write_access: true, can_manage_all: false, user: { subject: 'alice', display_name: 'Alice', email: 'alice@example.com' }, expires_at: null } })
      if (path === '/api/v1/profiles') return route.fulfill({ json: profilePage(route.request().url()) })
      if (path === '/api/v1/schedules/settings') return route.fulfill({ json: settings() })
      if (path === '/api/v1/templates') return route.fulfill({ json: templatePage(route.request().url()) })
      if (path === '/api/v1/services') {
        const params = new URL(request.url()).searchParams
        const codes = params.getAll('code')
        const { items } = services()
        if (params.get('search') === 'absent') return route.fulfill({ json: { ...services(), items: [] } })
        if (params.has('cursor') && failAppend) {
          failAppend = false
          return route.fulfill({ status: 503, json: {} })
        }
        if (params.get('search') === 'Space') return route.fulfill({ json: { ...services(), items: items.slice(1) } })
        if (codes.length === 2) await held
        if (codes.length) return route.fulfill({ json: { ...services(), items: items.filter(item => codes.includes(item.code)) } })
        return route.fulfill({ json: params.get('cursor') === 'next'
          ? { items: items.slice(1), next_cursor: null, prev_cursor: 'prev' }
          : { items: items.slice(0, 1), next_cursor: 'next', prev_cursor: null } })
      }
      if (path.endsWith('/occurrences')) return route.fulfill({ json: { items: [], next_cursor: null } })
      if (request.method() === 'PATCH') {
        written = request.postDataJSON()
        task = { ...task, ...written }
      }
      return route.fulfill({ json: task })
    })
    const title = locale === 'en' ? 'Services' : 'Сервисы'
    const selectedEnv = locale === 'en' ? 'ENV variables of the selected services' : 'Переменные ENV выбранных сервисов'
    await page.goto(`/schedules/${taskID}/edit`)
    const choices = page.getByRole('group', { name: title, exact: true })
    await expect(choices.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).toBeChecked()
    await expect(choices.getByText('Pull container images')).toBeVisible()
    await expect(choices.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).toHaveAccessibleDescription('Pull container images')
    // ENV names of the selection sit in one collapsed disclosure under the list.
    await expect(choices.getByText('GITLAB_REGISTRY_TOKEN', { exact: true })).not.toBeVisible()
    await choices.getByText(selectedEnv, { exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(choices.getByText('GITLAB_REGISTRY_TOKEN', { exact: true })).toBeVisible()
    await expect(choices.getByText('ORPHEUS_SPACE_API_KEY', { exact: true })).toHaveCount(0)
    await expect(choices.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).toBeChecked()
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toHaveCount(0)
    await choices.getByRole('button', { name: locale === 'en' ? 'Show more' : 'Показать ещё' }).click()
    await expect(page.getByText(locale === 'en' ? 'Could not load more services. Try again.' : 'Не удалось загрузить сервисы. Попробуйте ещё раз.')).toBeVisible()
    await choices.getByRole('button', { name: locale === 'en' ? 'Show more' : 'Показать ещё' }).press('Enter')
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toBeFocused()
    await expect(choices.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).toBeChecked()
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toBeVisible()
    await choices.getByRole('searchbox').fill('Space')
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toBeVisible()
    const lookup = page.waitForRequest(r => new URL(r.url()).searchParams.getAll('code').length === 2)
    await choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true }).focus()
    await page.keyboard.press('Space')
    await lookup
    await expect(choices.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).toBeChecked()
    await expect(choices.getByText('GITLAB_REGISTRY_TOKEN', { exact: true })).toBeVisible()
    finishLookup()
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toBeChecked()
    await expect(choices.getByText('ORPHEUS_SPACE_API_KEY', { exact: true })).toBeVisible()
    // A click on the description toggles its row too.
    await choices.getByText('Manage scheduled tasks').click()
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).not.toBeChecked()
    await choices.getByText('Manage scheduled tasks').click()
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toBeChecked()
    const input = choices.getByRole('searchbox')
    const searches: string[] = []
    page.on('request', request => {
      const term = new URL(request.url()).searchParams.get('search')
      if (term) searches.push(term)
    })
    await page.clock.install()
    await input.focus()
    await input.dispatchEvent('compositionstart')
    await input.evaluate((element: HTMLInputElement) => {
      element.value = 'intermediate'
      element.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
    })
    await page.clock.runFor(500)
    expect(searches).not.toContain('intermediate')
    await input.evaluate((element: HTMLInputElement) => { element.value = 'absent' })
    await input.dispatchEvent('compositionend')
    await page.clock.runFor(500)
    await expect(choices.getByRole('status')).toHaveText(locale === 'en' ? 'No matching services' : 'Сервисы не найдены')
    await expect(choices.getByRole('searchbox')).toBeFocused()
    await expect(choices.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).toBeChecked()
    const saved = choices.getByRole('checkbox', { name: 'GitLab Registry', exact: true })
    await saved.click()
    await expect(saved).toHaveCount(0)
    await choices.getByRole('searchbox').clear()
    await saved.check()
    await choices.getByRole('button', { name: locale === 'en' ? 'Show more' : 'Показать ещё' }).press('Enter')
    await expect(choices.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toBeFocused()
    await page.screenshot({ path: `test-results/services-editor-${locale}-${theme}.png`, fullPage: true })
    await page.getByRole('button', { name: locale === 'en' ? 'Save' : 'Сохранить', exact: true }).click()
    await expect(page).toHaveURL(`/schedules/${taskID}`)
    expect(written).toMatchObject({ services: ['gitlab-registry', 'orpheus-space'] })
    expect(written).not.toHaveProperty('env_from')
    // The card names the selection in one row; descriptions and ENV names open on focus or hover.
    const card = page.locator('dl > div').filter({ has: page.locator('dt', { hasText: title }) })
    const tooltip = page.getByRole('tooltip')
    await expect(card.getByRole('listitem')).toHaveText(['GitLab Registry,', 'Orpheus Space'])
    await expect(card.getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByText('Manage scheduled tasks')).toHaveCount(0)
    await card.getByRole('button', { name: 'Orpheus Space', exact: true }).focus()
    await expect(tooltip.getByText('Manage scheduled tasks', { exact: true })).toBeVisible()
    await expect(tooltip.getByRole('list', { name: locale === 'en' ? 'ENV variables' : 'Переменные ENV', exact: true }).getByRole('listitem')).toHaveText(['ORPHEUS_SPACE_API_KEY', 'ORPHEUS_SPACE_HOST'])
    await page.keyboard.press('Escape')
    await expect(tooltip).toHaveCount(0)
    await card.getByRole('button', { name: 'GitLab Registry', exact: true }).hover()
    await expect(tooltip.getByText('GITLAB_REGISTRY_TOKEN', { exact: true })).toBeVisible()
    await page.screenshot({ path: `test-results/services-card-${locale}-${theme}.png`, fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `test-results/services-mobile-${locale}-${theme}.png`, fullPage: true })
    expect(pageErrors).toEqual([])
  })
}

test('keyboard paging returns to search if the final response leaves no choices', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { mode: 'anonymous', authenticated: true, read_access: true, write_access: true, can_manage_all: true, user: null, expires_at: null } })
    if (path.endsWith('/profiles')) return route.fulfill({ json: profilePage(url.href) })
    if (path.endsWith('/templates')) return route.fulfill({ json: templatePage(url.href) })
    if (path.endsWith('/settings')) return route.fulfill({ json: settings() })
    if (path.endsWith('/services')) {
      const first = !url.searchParams.has('cursor') && !url.searchParams.has('code')
      return route.fulfill({ json: { ...services(), items: first ? services().items.slice(0, 1) : [], next_cursor: first ? 'last' : null } })
    }
    return route.fulfill({ json: schedule({ services: [] }) })
  })
  await page.goto(`/schedules/${taskID}/edit`)
  const group = page.getByRole('group', { name: 'Services', exact: true })
  await group.getByRole('checkbox', { name: 'GitLab Registry', exact: true }).click()
  await group.getByRole('checkbox', { name: 'gitlab-registry', exact: true }).click()
  await expect(group.getByRole('checkbox')).toHaveCount(0)
  await group.getByRole('button', { name: 'Show more' }).press('Enter')
  await expect(group.getByRole('searchbox')).toBeFocused()
})
