import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent } from 'storybook/test'
import { PaginationControls } from './pagination-controls'

const meta = {
  title: 'ui/PaginationControls',
  component: PaginationControls,
  args: { page: 1, pageSize: 25, total: 60, onPageChange: fn() },
  render: function Render(args) {
    const [page, setPage] = useState(args.page)
    return (
      <PaginationControls
        {...args}
        page={page}
        onPageChange={(next) => {
          args.onPageChange(next)
          setPage(next)
        }}
      />
    )
  },
} satisfies Meta<typeof PaginationControls>

export default meta
type Story = StoryObj<typeof meta>

const previous = () => screen.getByRole('button', { name: 'Previous' })
const next = () => screen.getByRole('button', { name: 'Next' })

export const WalksEveryPage: Story = {
  play: async () => {
    await expect(screen.getByText('Showing 1–25 of 60')).toBeInTheDocument()
    await expect(previous()).toBeDisabled()
    await userEvent.click(next())
    await expect(screen.getByText('Showing 26–50 of 60')).toBeInTheDocument()
    await userEvent.click(next())
    await expect(screen.getByText('Showing 51–60 of 60')).toBeInTheDocument()
    await expect(next()).toBeDisabled()
  },
}

// An old link can name a page that no longer exists.
export const PastTheEnd: Story = {
  args: { page: 9 },
  play: async ({ args }) => {
    await expect(screen.getByText('Showing 0 of 60')).toBeInTheDocument()
    await expect(next()).toBeDisabled()
    await userEvent.click(previous())
    await expect(args.onPageChange).toHaveBeenCalledWith(3)
    await expect(screen.getByText('Showing 51–60 of 60')).toBeInTheDocument()
  },
}

export const ExactlyFullLastPage: Story = {
  args: { total: 25 },
  play: async () => {
    await expect(screen.getByText('Showing 1–25 of 25')).toBeInTheDocument()
    await expect(next()).toBeDisabled()
  },
}
