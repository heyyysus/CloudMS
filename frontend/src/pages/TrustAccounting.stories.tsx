import type { Meta, StoryObj } from '@storybook/react-vite'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Carrier } from '@/api/carriers'
import type {
  TrustReportEntriesPage,
  TrustReportEntriesParams,
  TrustReportEntry,
  TrustReportSeriesPoint,
  TrustReportSummary,
} from '@/api/trustReport'
import TrustAccounting from './TrustAccounting'

const monthSummary: TrustReportSummary = {
  rangeStart: '2026-12-01',
  rangeEnd: '2026-12-06',
  granularity: 'day',
  openingBalance: '48250.00',
  totalIn: '1410.50',
  totalOut: '980.25',
  closingBalance: '48680.25',
}

const monthSeries: TrustReportSeriesPoint[] = [
  { bucketStart: '2026-12-01', balance: '48670.50', in: '420.50', out: '0.00' },
  { bucketStart: '2026-12-02', balance: '48290.25', in: '0.00', out: '380.25' },
  { bucketStart: '2026-12-03', balance: '48290.25', in: '0.00', out: '0.00' },
  { bucketStart: '2026-12-04', balance: '48930.25', in: '640.00', out: '0.00' },
  { bucketStart: '2026-12-05', balance: '48330.25', in: '0.00', out: '600.00' },
  { bucketStart: '2026-12-06', balance: '48680.25', in: '350.00', out: '0.00' },
]

const allTimeSummary: TrustReportSummary = {
  rangeStart: null,
  rangeEnd: '2026-12-06',
  granularity: 'month',
  openingBalance: '0.00',
  totalIn: '0.00',
  totalOut: '0.00',
  closingBalance: '0.00',
}

const carriers: Carrier[] = [
  { id: 'carrier-acme', name: 'Acme Mutual', isActive: true },
  // Retired, but its old sweeps are still in the ledger.
  { id: 'carrier-old', name: 'Old Harbor', isActive: false },
].map((carrier) => ({
  ...carrier,
  naic: '12345',
  phone: null,
  email: null,
  website: null,
  producerCode: null,
  notes: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}))

const sweep: TrustReportEntry = {
  id: 'entry-sweep',
  // 01:00 UTC on the 2nd is still the 1st for an agency in Chicago.
  entryDate: '2026-12-01',
  createdAt: '2026-12-02T01:00:00.000Z',
  entryType: 'carrier_sweep',
  direction: 'out',
  amount: '1380.25',
  note: null,
  clientId: 'client-jane',
  clientName: 'Jane Doe',
  policyId: 'policy-1',
  policyNumber: 'POL-1001',
  carrierId: 'carrier-acme',
  carrierName: 'Acme Mutual',
  itemType: 'new_business_sweep',
}

const payment: TrustReportEntry = {
  ...sweep,
  id: 'entry-payment',
  entryType: 'payment_received',
  direction: 'in',
  amount: '1500.00',
  carrierId: null,
  carrierName: null,
  itemType: null,
}

const fee: TrustReportEntry = {
  ...payment,
  id: 'entry-fee',
  entryType: 'agency_fee',
  direction: 'out',
  amount: '119.75',
  itemType: 'new_business_fee',
}

// Filters and pages like the real endpoint.
function entriesEndpoint(all: TrustReportEntry[]) {
  return async (params: TrustReportEntriesParams): Promise<TrustReportEntriesPage> => {
    const matches = all.filter(
      (entry) =>
        (!params.entryType || entry.entryType === params.entryType) &&
        (!params.itemType || entry.itemType === params.itemType) &&
        (!params.carrierId || entry.carrierId === params.carrierId)
    )
    const { limit, offset } = params
    return { rows: matches.slice(offset, offset + limit), total: matches.length, limit, offset }
  }
}

// Three pages: 60 payments, numbered so a page is recognisable, then a sweep.
const manyEntries = [
  ...Array.from({ length: 60 }, (_, i) => ({
    ...payment,
    id: `entry-${i + 1}`,
    policyNumber: `POL-${i + 1}`,
  })),
  sweep,
]

function CurrentUrl() {
  const { pathname, search } = useLocation()
  return <output data-testid="url" className="sr-only">{`${pathname}${search}`}</output>
}

const meta = {
  title: 'pages/TrustAccounting',
  component: TrustAccounting,
  parameters: { layout: 'fullscreen', url: '/admin/trust-accounting' },
  args: {
    getSummaryFn: fn(async () => monthSummary),
    getSeriesFn: fn(async () => monthSeries),
    getEntriesFn: fn(entriesEndpoint([sweep, payment, fee])),
    getCarriersFn: fn(async () => carriers),
  },
  decorators: [
    (Story, { parameters }) => (
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[parameters.url]}>
          <Story />
          <CurrentUrl />
        </MemoryRouter>
      </QueryClientProvider>
    ),
  ],
} satisfies Meta<typeof TrustAccounting>

export default meta
type Story = StoryObj<typeof meta>

async function choose(filter: string, option: string) {
  await userEvent.click(screen.getByRole('combobox', { name: filter }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
  // Radix keeps the rest of the page inert until the list has closed.
  await waitFor(() => expect(screen.queryByRole('option')).not.toBeInTheDocument())
}

async function ledger() {
  return within(await screen.findByRole('table', { name: 'Ledger entries' }))
}

function tile(label: string) {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling
}

function bars(canvasElement: HTMLElement) {
  return canvasElement.querySelectorAll('.recharts-bar-rectangle path')
}

export const Populated: Story = {
  play: async ({ canvasElement, args }) => {
    await screen.findByText('12/01/2026 – 12/06/2026')
    await expect(tile('Opening balance')).toHaveTextContent('$48,250.00')
    await expect(tile('Total in')).toHaveTextContent('$1,410.50')
    await expect(tile('Total out')).toHaveTextContent('$980.25')
    await expect(tile('Closing balance')).toHaveTextContent('$48,680.25')

    // No range in the URL means this month.
    await expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(args.getSummaryFn).toHaveBeenCalledWith('this-month', expect.anything())
    await expect(args.getSeriesFn).toHaveBeenCalledWith('this-month', expect.anything())

    // One bar per bucket that moved money: three in, two out.
    await waitFor(() => expect(bars(canvasElement)).toHaveLength(5))
    await expect(canvasElement.querySelector('.recharts-line-curve')).toBeInTheDocument()

    const row = screen.getByRole('row', { name: /Dec 2, 2026/ })
    await expect(within(row).getByText('$380.25')).toBeInTheDocument()
    await expect(within(row).getByText('$48,290.25')).toBeInTheDocument()
  },
}

// The two panels are read together, so one date must sit at one x position.
export const PanelsShareTheSameDates: Story = {
  play: async ({ canvasElement }) => {
    await screen.findByText('Running balance')
    const tickPositions = (surface: Element) =>
      [...surface.querySelectorAll('.recharts-xAxis-tick-labels text')].map(
        (tick) => `${tick.textContent}@${Math.round(Number(tick.getAttribute('x')))}`
      )
    await waitFor(() => {
      const [balance, movement] = canvasElement.querySelectorAll('[data-slot="chart"]')
      expect(tickPositions(balance).length).toBeGreaterThan(0)
      expect(tickPositions(balance)).toEqual(tickPositions(movement))
    })
  },
}

export const HoveringShowsBothPanels: Story = {
  play: async ({ canvasElement }) => {
    await screen.findByText('Running balance')
    const surface = await waitFor(() => {
      const element = canvasElement.querySelector('.recharts-wrapper')
      expect(element).toBeInTheDocument()
      return element as HTMLElement
    })
    const { left, top, width, height } = surface.getBoundingClientRect()
    await userEvent.pointer({
      target: surface,
      coords: { clientX: left + width - 20, clientY: top + height / 2 },
    })
    await waitFor(() => {
      const tooltips = [...canvasElement.querySelectorAll('[data-slot="chart-tooltip"]')]
      expect(tooltips).toHaveLength(2)
      expect(tooltips[0]).toHaveTextContent('Dec 6, 2026Balance$48,680.25')
      expect(tooltips[1]).toHaveTextContent('Dec 6, 2026Money in$350.00Money out$0.00')
    })
  },
}

export const ChoosingARangeUpdatesTheUrl: Story = {
  parameters: { url: '/admin/trust-accounting?carrierId=carrier-acme&page=2' },
  play: async ({ args }) => {
    await screen.findByText('Running balance')
    await userEvent.click(screen.getByRole('button', { name: 'Year to date' }))
    await waitFor(() =>
      expect(screen.getByTestId('url')).toHaveTextContent(
        '/admin/trust-accounting?carrierId=carrier-acme&range=ytd'
      )
    )
    await expect(args.getSummaryFn).toHaveBeenLastCalledWith('ytd', expect.anything())
    await expect(args.getSeriesFn).toHaveBeenLastCalledWith('ytd', expect.anything())
  },
}

export const RangeComesFromTheUrl: Story = {
  parameters: { url: '/admin/trust-accounting?range=last-3-months' },
  play: async ({ args }) => {
    await screen.findByText('Running balance')
    await expect(screen.getByRole('button', { name: 'Last 3 months' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(args.getSummaryFn).toHaveBeenCalledWith('last-3-months', expect.anything())
  },
}

// What the page looks like on the first of a month.
export const SingleBucket: Story = {
  args: {
    getSummaryFn: fn(async () => ({
      ...monthSummary,
      rangeEnd: '2026-12-01',
      totalIn: '420.50',
      totalOut: '0.00',
      closingBalance: '48670.50',
    })),
    getSeriesFn: fn(async () => monthSeries.slice(0, 1)),
  },
  play: async ({ canvasElement }) => {
    await screen.findByText('Running balance')
    // A single point draws no line, so it must show as a dot.
    await waitFor(() =>
      expect(canvasElement.querySelector('.recharts-line-dot')).toBeInTheDocument()
    )
    await expect(bars(canvasElement)).toHaveLength(1)
  },
}

export const NoActivityEver: Story = {
  parameters: { url: '/admin/trust-accounting?range=all-time' },
  args: {
    getSummaryFn: fn(async () => allTimeSummary),
    getSeriesFn: fn(async () => []),
    getEntriesFn: fn(entriesEndpoint([])),
  },
  play: async ({ canvasElement }) => {
    await expect(await screen.findByText('No trust activity yet.')).toBeInTheDocument()
    await expect(screen.getByText('Through 12/06/2026')).toBeInTheDocument()
    await expect(tile('Closing balance')).toHaveTextContent('$0.00')
    await expect(await screen.findByText('No entries in this date range.')).toBeInTheDocument()
    await expect(canvasElement.querySelector('[data-slot="chart"]')).not.toBeInTheDocument()
  },
}

export const NegativeBalance: Story = {
  args: {
    getSummaryFn: fn(async () => ({
      ...monthSummary,
      openingBalance: '100.00',
      totalIn: '0.00',
      totalOut: '350.00',
      closingBalance: '-250.00',
    })),
    getSeriesFn: fn(async () => [
      { bucketStart: '2026-12-01', balance: '100.00', in: '0.00', out: '0.00' },
      { bucketStart: '2026-12-02', balance: '-250.00', in: '0.00', out: '350.00' },
    ]),
  },
  play: async () => {
    await screen.findByText('Running balance')
    await expect(tile('Closing balance')).toHaveTextContent('-$250.00')
  },
}

export const LoadError: Story = {
  args: {
    getSeriesFn: fn(async () => {
      throw new Error('boom')
    }),
  },
  play: async () => {
    await expect(await screen.findByText('Failed to load the trust report.')).toBeInTheDocument()
    // The ledger is its own request, so it still shows.
    await expect((await ledger()).getByText('$1,500.00')).toBeInTheDocument()
  },
}

export const LedgerEntries: Story = {
  play: async ({ args }) => {
    const table = await ledger()
    const cells = (row: HTMLElement) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
    const [, ...rows] = table.getAllByRole('row')
    await expect(rows.map(cells)).toEqual([
      // The date is the agency's day, not the browser's reading of createdAt.
      ['12/01/2026', 'Jane Doe', 'POL-1001', 'Carrier sweep', 'New business sweep', 'Acme Mutual', 'Out', '$1,380.25'],
      ['12/01/2026', 'Jane Doe', 'POL-1001', 'Payment received', '—', '—', 'In', '$1,500.00'],
      ['12/01/2026', 'Jane Doe', 'POL-1001', 'Agency fee', 'New business fee', '—', 'Out', '$119.75'],
    ])
    await expect(table.getAllByRole('link', { name: 'Jane Doe' })[0]).toHaveAttribute(
      'href',
      '/clients/client-jane'
    )
    await expect(args.getEntriesFn).toHaveBeenCalledWith(
      expect.objectContaining({ range: 'this-month', limit: 25, offset: 0 }),
      expect.anything()
    )

    // Everything fits on one page.
    await expect(screen.getByText('Showing 1–3 of 3')).toBeInTheDocument()
    await expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    await expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  },
}

export const FilteringStartsAtPageOne: Story = {
  parameters: { url: '/admin/trust-accounting?range=ytd&page=3' },
  args: { getEntriesFn: fn(entriesEndpoint(manyEntries)) },
  play: async () => {
    await expect(await screen.findByText('Showing 51–61 of 61')).toBeInTheDocument()

    await choose('Carrier', 'Acme Mutual')
    await expect(await screen.findByText('Showing 1–1 of 1')).toBeInTheDocument()
    await expect(screen.getByTestId('url')).toHaveTextContent(
      '/admin/trust-accounting?range=ytd&carrierId=carrier-acme'
    )
    await expect(screen.getByRole('combobox', { name: 'Carrier' })).toHaveAccessibleDescription(
      'Only carrier sweeps are shown, because no other entry has a carrier.'
    )
  },
}

export const ItemTypeSaysItHidesPayments: Story = {
  play: async () => {
    const hint = 'Payments received are hidden, because they have no item type.'
    await ledger()
    await expect(screen.queryByText(hint)).not.toBeInTheDocument()

    await choose('Item type', 'New business fee')
    await expect(await screen.findByText('Showing 1–1 of 1')).toBeInTheDocument()
    await expect(screen.getByText(hint)).toBeInTheDocument()

    await choose('Item type', 'All item types')
    await expect(await screen.findByText('Showing 1–3 of 3')).toBeInTheDocument()
    await expect(screen.queryByText(hint)).not.toBeInTheDocument()
  },
}

export const FilteredToEmpty: Story = {
  play: async () => {
    await ledger()
    await choose('Carrier', 'Old Harbor')
    await expect(await screen.findByText('No entries match these filters.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await expect(await screen.findByText('Showing 1–3 of 3')).toBeInTheDocument()
    await expect(screen.getByTestId('url')).toHaveTextContent(/^\/admin\/trust-accounting$/)
  },
}

export const FiltersAndPageComeFromTheUrl: Story = {
  parameters: { url: '/admin/trust-accounting?entryType=payment_received&page=2' },
  args: { getEntriesFn: fn(entriesEndpoint(manyEntries)) },
  play: async () => {
    await expect(await screen.findByText('Showing 26–50 of 60')).toBeInTheDocument()
    await expect(screen.getByRole('combobox', { name: 'Entry type' })).toHaveTextContent(
      'Payment received'
    )
    await expect((await ledger()).getByText('POL-26')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await expect(await screen.findByText('Showing 51–60 of 60')).toBeInTheDocument()
    await expect(screen.getByTestId('url')).toHaveTextContent('entryType=payment_received&page=3')
  },
}

export const EntriesFailToLoad: Story = {
  args: {
    getEntriesFn: fn(async ({ range }: TrustReportEntriesParams): Promise<TrustReportEntriesPage> => {
      throw new Error(`no entries for ${range}`)
    }),
  },
  play: async () => {
    await expect(await screen.findByText('Failed to load ledger entries.')).toBeInTheDocument()
    await expect(await screen.findByText('Running balance')).toBeInTheDocument()
  },
}
