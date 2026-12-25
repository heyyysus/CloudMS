import type { Meta, StoryObj } from '@storybook/react-vite'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import Platform from './Platform'
import { ApiError } from '@/api/client'
import type { User } from '@/api/auth'
import type { CreateOrganizationResult, OrganizationListItem } from '@/api/organizations'
import { AuthContext, type AuthContextValue } from '@/auth/auth-context'
import { ToastProvider } from '@/components/ui/toast'

const acme: OrganizationListItem = { id: 'org-1', name: 'Acme Insurance', slug: 'acme' }
const beacon: OrganizationListItem = { id: 'org-2', name: 'Beacon Agency', slug: 'beacon' }

const owner: User = {
  id: 'usr-1',
  email: 'owner@acme.test',
  name: 'Olive Owner',
  isPlatformOwner: true,
  avatarVersion: null,
}

function auth(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user: owner,
    org: null,
    memberships: [],
    role: null,
    loading: false,
    setMe: fn(),
    setOrg: fn(async () => {}),
    ...overrides,
  }
}

function createTestQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function createResult(): CreateOrganizationResult {
  return {
    organization: { id: 'org-3', name: 'New Org', slug: 'new-org' },
    admin: { id: 'usr-9', email: 'admin@neworg.test', name: null, role: 'admin' },
    email: { status: 'sent', resendId: 'msg_1' },
  }
}

async function fillForm(
  canvasElement: HTMLElement,
  values: { name: string; slug: string; adminEmail: string }
) {
  const canvas = within(canvasElement)
  await userEvent.type(canvas.getByLabelText('Organization name'), values.name)
  await userEvent.type(canvas.getByLabelText('Slug'), values.slug)
  await userEvent.type(canvas.getByLabelText('Admin email'), values.adminEmail)
  await userEvent.click(canvas.getByRole('button', { name: /create organization/i }))
}

const meta = {
  title: 'pages/Platform',
  component: Platform,
  parameters: { layout: 'fullscreen' },
  args: {
    listOrganizationsFn: fn(async () => [acme, beacon]),
    createOrganizationFn: fn(async () => createResult()),
  },
  decorators: [
    (Story, { parameters }) => (
      <QueryClientProvider client={createTestQueryClient()}>
        <AuthContext.Provider value={(parameters.auth as AuthContextValue) ?? auth()}>
          <ToastProvider>
            <MemoryRouter initialEntries={['/platform']}>
              <Routes>
                <Route path="/platform" element={<Story />} />
                <Route path="/home" element={<p>home page</p>} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthContext.Provider>
      </QueryClientProvider>
    ),
  ],
} satisfies Meta<typeof Platform>

export default meta
type Story = StoryObj<typeof meta>

export const ListsOrganizations: Story = {
  play: async () => {
    await expect(await screen.findByText('Acme Insurance')).toBeInTheDocument()
    await expect(await screen.findByText('Beacon Agency')).toBeInTheDocument()
  },
}

export const EmptyState: Story = {
  args: {
    listOrganizationsFn: fn(async () => []),
  },
  play: async () => {
    await expect(await screen.findByText('No organizations yet.')).toBeInTheDocument()
  },
}

export const LoadError: Story = {
  args: {
    listOrganizationsFn: fn(async () => {
      throw new Error('boom')
    }),
  },
  play: async () => {
    await expect(await screen.findByText('Failed to load organizations.')).toBeInTheDocument()
  },
}

export const CreateSucceeds: Story = {
  parameters: { auth: auth() },
  play: async ({ canvasElement, args, parameters }) => {
    await screen.findByText('Acme Insurance')
    await fillForm(canvasElement, {
      name: 'New Org',
      slug: 'new-org',
      adminEmail: 'admin@neworg.test',
    })

    await expect(args.createOrganizationFn).toHaveBeenCalledWith(
      {
        name: 'New Org',
        slug: 'new-org',
        admin: { email: 'admin@neworg.test', name: null },
      },
      expect.anything()
    )
    await waitFor(() =>
      expect(within(canvasElement).getByLabelText('Organization name')).toHaveValue('')
    )
    // Someone else is the admin, so the owner's own session must not move.
    await expect((parameters.auth as AuthContextValue).setOrg).not.toHaveBeenCalled()
  },
}

const seatsOwner = fn(async () => ({
  ...createResult(),
  admin: { id: owner.id, email: owner.email, name: owner.name, role: 'admin' as const },
}))

export const SeatingYourselfOpensTheOrg: Story = {
  args: { createOrganizationFn: seatsOwner },
  parameters: { auth: auth() },
  play: async ({ canvasElement, parameters }) => {
    await screen.findByText('Acme Insurance')
    await fillForm(canvasElement, { name: 'New Org', slug: 'new-org', adminEmail: owner.email })

    await expect(await within(canvasElement).findByText('home page')).toBeInTheDocument()
    await expect((parameters.auth as AuthContextValue).setOrg).toHaveBeenCalledWith('org-3')
  },
}

export const SeatingYourselfButOpenFails: Story = {
  args: { createOrganizationFn: seatsOwner },
  parameters: {
    auth: auth({
      setOrg: fn(async () => {
        throw new Error('nope')
      }),
    }),
  },
  play: async ({ canvasElement }) => {
    await screen.findByText('Acme Insurance')
    await fillForm(canvasElement, { name: 'New Org', slug: 'new-org', adminEmail: owner.email })

    await expect(
      await screen.findByText(/New Org was created but couldn't be opened/)
    ).toBeInTheDocument()
    await expect(within(canvasElement).queryByText('home page')).not.toBeInTheDocument()
  },
}

export const DuplicateSlugKeepsForm: Story = {
  args: {
    createOrganizationFn: fn(async () => {
      throw new ApiError(409, 'An organization with this slug already exists')
    }),
  },
  play: async ({ canvasElement }) => {
    await screen.findByText('Acme Insurance')
    await fillForm(canvasElement, { name: 'Dupe Org', slug: 'acme', adminEmail: 'admin@dupe.test' })

    await expect(
      await within(canvasElement).findByText('An organization with this slug already exists')
    ).toBeInTheDocument()
    await expect(within(canvasElement).getByLabelText('Organization name')).toHaveValue('Dupe Org')
    await expect(within(canvasElement).getByLabelText('Slug')).toHaveValue('acme')
  },
}

export const CreateSucceedsButEmailFails: Story = {
  args: {
    createOrganizationFn: fn(async () => ({
      ...createResult(),
      email: { status: 'failed' as const, error: 'Resend rejected the address' },
    })),
  },
  play: async ({ canvasElement }) => {
    await screen.findByText('Acme Insurance')
    await fillForm(canvasElement, {
      name: 'New Org',
      slug: 'new-org',
      adminEmail: 'admin@neworg.test',
    })

    await expect(await within(canvasElement).findByRole('status')).toHaveTextContent(
      'New Org was created, but the welcome email to admin@neworg.test failed: Resend rejected the address'
    )
  },
}

// The page lives outside AppLayout, so these two links are its only exits.
export const HasExitLinks: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('link', { name: /back to app/i })).toHaveAttribute('href', '/home')
    await expect(canvas.getByRole('link', { name: /log out/i })).toHaveAttribute('href', '/logout')
  },
}
