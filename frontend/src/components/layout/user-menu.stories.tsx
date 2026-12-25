import type { Meta, StoryObj } from '@storybook/react-vite'
import { MemoryRouter } from 'react-router'
import { expect, screen, userEvent, within } from 'storybook/test'
import { UserMenu } from './user-menu'

const meta = {
  title: 'layout/UserMenu',
  component: UserMenu,
  tags: ['autodocs'],
  decorators: [
    (Story) => (
      <MemoryRouter>
        <Story />
      </MemoryRouter>
    ),
  ],
} satisfies Meta<typeof UserMenu>

export default meta
type Story = StoryObj<typeof meta>

export const Admin: Story = {
  args: {
    user: { id: '1', email: 'jesus@cloudms.dev', name: 'Jesus Velarde', isPlatformOwner: false, avatarVersion: null },
    role: 'admin',
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button'))
    await expect(await screen.findByRole('menuitem', { name: 'Log out' })).toBeInTheDocument()
    await expect(screen.queryByRole('menuitem', { name: 'Organizations' })).not.toBeInTheDocument()
  },
}

// The only way back to /platform once the owner belongs to an organization.
export const PlatformOwner: Story = {
  args: {
    user: { id: '3', email: 'owner@cloudms.dev', name: 'Olive Owner', isPlatformOwner: true, avatarVersion: null },
    role: 'admin',
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button'))
    await expect(await screen.findByRole('menuitem', { name: 'Organizations' })).toHaveAttribute(
      'href',
      '/platform'
    )
  },
}

export const StaffNoName: Story = {
  args: {
    user: { id: '2', email: 'staff@cloudms.dev', name: null, isPlatformOwner: false, avatarVersion: null },
    role: 'staff',
  },
}
