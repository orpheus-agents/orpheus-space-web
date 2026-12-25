import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import { services } from '../src/test/fixtures'
import { ProfileHarness, type Profiles, type Templates } from '../src/api/generated'
const saml = !!process.env.INTEGRATION_SAML
test.describe.configure({ mode: 'serial' })

test('real catalogs, nginx and Space enforce catalog validation and allow offline pause and delete', async ({ page, request, baseURL }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
  await page.goto('/schedules/new')
  if (saml) {
    await expect(page).toHaveURL(new RegExp(`localhost:${process.env.ORPHEUS_SPACE_WEB_IDP_PORT || '19444'}`))
    await page.getByLabel('Username or email').fill('operator')
    await page.getByLabel('Password', { exact: true }).fill('fixture-password')
    const callback = page.waitForResponse((r) => new URL(r.url()).pathname === '/auth/callback')
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
    expect((await callback).status()).toBe(303)
  }
  await expect(page.getByRole('heading', { name: 'New schedule' })).toBeVisible()
  expect(await (await page.request.get('/api/v1/services')).json()).toEqual(services())
  await expect(page.getByRole('textbox', { name: /^Owner email/ })).toHaveValue(saml ? 'operator@example.test' : '')
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toHaveText('default')
  await expect(page.getByRole('button', { name: 'Sandbox template', exact: true })).toHaveText('fixture')
  await page.getByRole('button', { name: 'Profile', exact: true }).click()
  const researchPage = page.waitForResponse((r) => {
    const url = new URL(r.url())
    return url.pathname === '/api/v1/profiles' && url.searchParams.get('name_contains') === 'research'
  })
  await page.getByRole('searchbox', { name: 'Search', exact: true }).fill('research')
  const profiles: Profiles = await (await researchPage).json()
  expect(profiles.items.find((profile) => profile.name === 'research')?.harness).toBe(ProfileHarness.opencode)
  await expect(page.getByRole('option', { name: /research/ })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const templatePage = page.waitForResponse(r => {
    const url = new URL(r.url())
    return url.pathname === '/api/v1/templates' && url.searchParams.get('harness') === ProfileHarness.opencode
  })
  await page.keyboard.press('Enter')
  const templates: Templates = await (await templatePage).json()
  expect(templates.items.map(item => item.name)).toEqual(['reports:v2'])
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toHaveText('research')
  await expect(page.getByText('This template does not support the selected profile’s harness.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Sandbox template', exact: true }).click()
  await expect(page.getByRole('option', { name: /fixture/ })).toBeDisabled()
  await page.getByRole('option', { name: /reports:v2/ }).click()
  const serviceSearch = page.getByRole('group', { name: 'Services', exact: true }).getByRole('searchbox')
  await serviceSearch.fill('container')
  await expect(page.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).not.toBeChecked()
  await page.getByRole('checkbox', { name: 'GitLab Registry', exact: true }).check()
  await serviceSearch.fill('Orpheus')
  await expect(page.getByRole('checkbox', { name: 'Orpheus Space', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'GitLab Registry', exact: true })).toBeChecked()
  await page.getByLabel('Name', { exact: true }).fill('Browser integration')
  const prompt = '---\nsource: integration\n---\n## Instructions\n\nTest with **core offline**'
  await page.getByLabel('Prompt', { exact: true }).fill(prompt)
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('paused')
  // The API names the invalid field; the message lands under it, not only in a toast.
  await page.getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('custom')
  await page.getByRole('textbox', { name: 'Expression', exact: true }).fill('0 9 * *')
  await page.getByRole('button', { name: 'Preview next runs' }).click()
  await expect(page.getByRole('alert')).toContainText('Check the cron expression')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  // The toast arrives with the 422; the field keeps its message until the field changes.
  await expect(page.getByText('Could not save. Check the highlighted fields.')).toBeVisible()
  await expect(page.getByRole('alert').first()).toContainText('Check the cron expression')
  await expect(page.getByRole('heading', { name: 'New schedule' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('weekdays')
  await expect(page.getByText(/Monday through Friday/)).toBeVisible()
  await page.getByRole('button', { name: 'Preview next runs' }).click()
  await expect(page.getByText(/^Times in /)).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Browser integration' })).toBeVisible()
  await expect(page.locator('.frontmatter')).toContainText('source: integration')
  await expect(page.locator('.prose-output strong')).toHaveText('core offline')
  const id = new URL(page.url()).pathname.split('/').pop()!
  const stored = await (await page.request.get(`/api/v1/schedules/${id}`)).json()
  expect(stored).toMatchObject({ profile: 'research', template: 'reports:v2', model: null, services: ['gitlab-registry'] })
  const auth = await page.request.get('/api/v1/auth/session')
  expect((await auth.json()).write_access).toBe(true)
  expect((await page.request.patch(`/api/v1/schedules/${id}`, { data: { name: 'Forbidden' } })).status()).toBe(403)
  expect((await page.request.get('/api/v1/schedules', { headers: { Authorization: 'Bearer invalid' } })).status()).toBe(401)
  // Ordinary edits and resume validate the template while core is available.
  await page.getByRole('link', { name: 'Edit schedule' }).click()
  await expect(page.getByRole('button', { name: 'Sandbox template', exact: true })).toHaveText('reports:v2')
  await expect(page.getByText('Tools for reports', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: /^Owner email/ }).fill('other@example.com')
  await page.getByRole('combobox', { name: 'Session', exact: true }).selectOption('reuse')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('other@example.com', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  if (!process.env.COMPOSE_PROJECT_NAME || !process.env.COMPOSE_FILE) throw new Error('Run through npm run test:integration to configure the disposable stack')
  const compose = ['compose']
  execFileSync('docker', [...compose, 'stop', 'core'], { stdio: 'pipe' })
  try {
    const unavailable = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/profiles' && r.status() === 503)
    await page.getByRole('link', { name: 'Edit schedule' }).click()
    await unavailable
    await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Profile', exact: true })).toHaveText('research')
    await expect(page.getByText('Reconnecting…')).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveText(prompt, { useInnerText: true })
    await expect(page.getByRole('textbox', { name: /^Owner email/ })).toHaveValue('other@example.com')
    await expect(page.getByText('Could not check the template. You can save once Orpheus responds.', { exact: true })).toBeVisible()
    await page.getByRole('textbox', { name: /^Owner email/ }).fill('offline@example.com')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Could not check the template.' })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/schedules/${id}/edit$`))
    const headers = { Origin: baseURL!, 'X-Orpheus-CSRF': '1' }
    // The backend also rejects edits, including clearing services, without a checked template.
    for (const data of [{ owner_email: 'offline@example.com' }, { services: [] }]) {
      const rejected = await page.request.patch(`/api/v1/schedules/${id}`, { headers, data })
      expect(rejected.status()).toBe(503)
      expect((await rejected.json()).error.code).toBe('core_unavailable')
    }
    expect(await (await page.request.get(`/api/v1/schedules/${id}`)).json()).toMatchObject({ owner_email: 'other@example.com', services: ['gitlab-registry'], status: 'active' })
    await page.getByRole('link', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'Reset context' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
    const pause = page.waitForResponse((response) => response.request().method() === 'PATCH' && new URL(response.url()).pathname === `/api/v1/schedules/${id}`)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    const paused = await pause
    expect(paused.status()).toBe(200)
    expect(paused.request().postDataJSON()).toEqual({ status: 'paused' })
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
    const failedResume = page.waitForResponse((response) => response.request().method() === 'PATCH' && new URL(response.url()).pathname === `/api/v1/schedules/${id}`)
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    expect((await failedResume).status()).toBe(503)
    await expect(page.getByText('Cannot check the profile, template and services while Orpheus is unavailable. Try resuming later.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeEnabled()
    expect((await (await page.request.get(`/api/v1/schedules/${id}`)).json()).status).toBe('paused')
    // Manual acceptance uses Space's database even while core is offline.
    const manualResponse = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1/schedules/${id}/run`)
    await page.getByRole('button', { name: 'Run now', exact: true }).click()
    const accepted = await manualResponse
    expect(accepted.status()).toBe(202)
    const manual = await accepted.json()
    expect(manual).toMatchObject({ schedule_id: id, trigger: 'manual', state: 'pending', run_id: null })
    const replay = await page.request.post(`/api/v1/schedules/${id}/run`, { headers: { ...headers, 'Idempotency-Key': accepted.request().headers()['idempotency-key']! } })
    expect(replay.status()).toBe(202)
    expect((await replay.json()).id).toBe(manual.id)
    await page.getByRole('button', { name: 'Run now', exact: true }).click()
    await expect(page.getByText('The previous run has not finished yet.')).toBeVisible()
    expect(await (await page.request.get(`/api/v1/schedules/${id}`)).json()).toMatchObject({ status: 'paused', next_run_at: null, cron: stored.cron })
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Schedules', exact: true })).toBeVisible()
    expect((await request.get('/api/v1/no-such-route', { headers: { Authorization: 'Bearer integration-only-key' } })).status()).toBe(404)
    expect((await request.get('/assets/missing.js')).status()).toBe(404)
    expect((await request.get('/index.html')).headers()['cache-control']).toContain('no-store')
  } finally {
    execFileSync('docker', [...compose, 'up', '-d', '--wait', '--wait-timeout', '60', 'core'], { stdio: 'pipe' })
  }
  if (saml) {
    const cookies = await page.context().cookies()
    expect(cookies.find((c) => c.name === '__Host-orpheus_space_session')).toMatchObject({ secure: true, httpOnly: true, path: '/' })
    expect(cookies.find((c) => c.name === '__Host-orpheus_session')).toBeUndefined()
    // An existing Keycloak SSO session does not bypass the other client's role gate.
    await page.goto(
      `https://localhost:${process.env.ORPHEUS_SPACE_WEB_IDP_PORT || '19444'}/realms/orpheus-space-web/protocol/saml/clients/technical-panel`,
    )
    await expect(page.getByText(/access denied|access is denied/i)).toBeVisible()
    expect((await page.request.get(baseURL! + '/api/v1/schedules')).status()).toBe(200)
    await page.goto('/schedules')
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    expect((await page.request.get('/api/v1/schedules')).status()).toBe(401)
  } else {
    expect((await page.request.post('/auth/logout', { headers: { Origin: baseURL!, 'X-Orpheus-CSRF': '1' } })).status()).toBe(204)
  }
})

test('real SAML separates admin, owner and another user while Bearer retains full access', async ({ browser, baseURL }) => {
  test.skip(!saml, 'Requires SAML identities')
  test.setTimeout(120_000)
  const contexts = await Promise.all(['alice', 'bob', 'operator'].map(() => browser.newContext({ baseURL, ignoreHTTPSErrors: true })))
  try {
    const pages = []
    for (const [index, username] of ['alice', 'bob', 'operator'].entries()) {
      const page = await contexts[index].newPage()
      await page.addInitScript(() => localStorage.setItem('orpheus_locale', 'en'))
      await page.goto('/schedules')
      await page.getByLabel('Username or email').fill(username)
      await page.getByLabel('Password', { exact: true }).fill('fixture-password')
      await page.getByRole('button', { name: 'Sign In', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Schedules', exact: true })).toBeVisible()
      const state = await (await page.request.get('/api/v1/auth/session')).json()
      expect(state).toMatchObject({ write_access: true, can_manage_all: username === 'operator', user: { email: `${username}@example.test` } })
      pages.push(page)
    }
    const [alice, bob, admin] = pages
    await alice.goto('/schedules/new')
    await expect(alice.getByRole('textbox', { name: /^Owner email/ })).toHaveAttribute('readonly', '')
    await expect(alice.getByRole('textbox', { name: /^Owner email/ })).toHaveValue('alice@example.test')
    await alice.getByRole('checkbox', { name: 'Orpheus Space', exact: true }).check()
    await alice.getByLabel('Name', { exact: true }).fill('Owner access integration')
    await alice.getByLabel('Prompt', { exact: true }).fill('Test ownership')
    await expect(alice.getByRole('button', { name: 'Profile', exact: true })).toHaveText('default')
    await alice.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(alice.getByRole('heading', { name: 'Owner access integration' })).toBeVisible()
    const path = new URL(alice.url()).pathname, apiPath = `/api/v1${path}`
    expect((await (await alice.request.get(apiPath)).json()).services).toEqual(['orpheus-space'])
    const headers = { Origin: baseURL!, 'X-Orpheus-CSRF': '1' }
    await bob.goto(path)
    await expect(bob.locator('dl > div').filter({ has: bob.locator('dt', { hasText: 'Services' }) }).getByRole('listitem')).toHaveText(['Orpheus Space'])
    await expect(bob.getByRole('link', { name: 'Edit schedule' })).toHaveCount(0)
    await expect(bob.getByText('This schedule is available for viewing only.')).toBeVisible()
    await bob.goto(`${path}/edit`)
    await expect(bob).toHaveURL(new RegExp(`${path}$`))
    expect((await bob.request.patch(apiPath, { headers, data: { name: 'Forbidden' } })).status()).toBe(403)
    expect((await bob.request.delete(apiPath, { headers })).status()).toBe(403)
    expect((await bob.request.post(`${apiPath}/reset-session`, { headers })).status()).toBe(403)
    for (const owner of ['bob@example.test', null]) {
      expect((await alice.request.patch(apiPath, { headers, data: { owner_email: owner } })).status()).toBe(403)
      expect((await alice.request.post('/api/v1/schedules', { headers, data: { name: 'Forbidden', prompt: 'Work', cron: '0 9 * * *', timezone: 'UTC', owner_email: owner } })).status()).toBe(403)
    }
    expect((await alice.request.patch(apiPath, { headers, data: { status: 'paused' } })).status()).toBe(200)
    expect((await alice.request.post(`${apiPath}/reset-session`, { headers })).status()).toBe(200)
    expect((await bob.request.get(`${apiPath}/occurrences`)).status()).toBe(200)
    await admin.goto(`${path}/edit`)
    await expect(admin.getByRole('textbox', { name: /^Owner email/ })).toBeEditable()
    await admin.getByRole('textbox', { name: /^Owner email/ }).fill('bob@example.test')
    await admin.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(admin).toHaveURL(new RegExp(`${path}$`))
    expect((await alice.request.patch(apiPath, { headers, data: { status: 'active' } })).status()).toBe(403)
    expect((await bob.request.patch(apiPath, { headers, data: { status: 'active' } })).status()).toBe(200)
    // Bearer wins over Alice's now-unprivileged cookie and needs no CSRF headers.
    const bearer = { Authorization: 'Bearer integration-only-key' }
    expect((await alice.request.patch(apiPath, { headers: bearer, data: { owner_email: null } })).status()).toBe(200)
    expect((await bob.request.patch(apiPath, { headers, data: { owner_email: 'bob@example.test' } })).status()).toBe(403)
    expect((await alice.request.delete(apiPath, { headers: bearer })).status()).toBe(204)
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
  }
})
