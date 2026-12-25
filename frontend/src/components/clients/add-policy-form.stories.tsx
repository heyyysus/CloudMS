import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { AddPolicyForm, type ClientAddressFields, type ExistingDriverOption } from './add-policy-dialog'
import type { Carrier } from '@/api/carriers'
import type { PolicyDetail, Vehicle } from '@/api/policies'

const client: ClientAddressFields = {
  mailingAddress1: '42 Wallaby Way, Sydney',
  mailingAddress2: null,
  mailingCity: null,
  mailingState: null,
  mailingZip: null,
  physicalAddress1: '1 Ocean Ave, Sydney',
  physicalAddress2: null,
  physicalCity: null,
  physicalState: null,
  physicalZip: null,
}

const carriers: Carrier[] = [
  {
    id: '7',
    name: 'Acme Insurance',
    naic: '12345',
    isActive: true,
    phone: null,
    email: null,
    website: null,
    producerCode: null,
    notes: null,
    createdAt: '2026-07-14T17:48:07.653Z',
    updatedAt: '2026-07-14T17:48:07.653Z',
  },
  {
    id: '8',
    name: 'Umbrella Corp',
    naic: '54321',
    isActive: true,
    phone: null,
    email: null,
    website: null,
    producerCode: null,
    notes: null,
    createdAt: '2026-07-14T17:48:07.653Z',
    updatedAt: '2026-07-14T17:48:07.653Z',
  },
]

const existingVehicles: Vehicle[] = [
  {
    id: '501',
    policyId: '900',
    vin: '1HGCM82633A004352',
    make: 'Honda',
    model: 'Accord',
    year: 2018,
    garagingZip: '90210',
    coverageBi: '50/100',
    coveragePd: '25',
    coverageUmbi: null,
    coverageUmpd: null,
    coverageCdw: null,
    coverageMedpay: null,
    coverageColl: '500',
    coverageComp: '500',
    coverageRentalReimbursement: null,
    coverageTowing: null,
    createdAt: '2026-07-14T17:48:07.653Z',
    updatedAt: '2026-07-14T17:48:07.653Z',
  },
]

const existingDrivers: ExistingDriverOption[] = [
  {
    personId: '229',
    person: {
      id: '229',
      firstName: 'Jane',
      lastName: 'Doe',
      dateOfBirth: '1987-07-22',
      maritalStatus: 'married',
      gender: 'f',
      relationToInsured: 'self',
      createdAt: '2026-07-14T17:48:07.653Z',
      updatedAt: '2026-07-14T17:48:07.653Z',
    },
  },
  {
    personId: '230',
    person: {
      id: '230',
      firstName: 'John',
      lastName: 'Doe',
      dateOfBirth: '1985-03-11',
      maritalStatus: 'married',
      gender: 'm',
      relationToInsured: 'spouse',
      createdAt: '2026-07-14T17:48:07.653Z',
      updatedAt: '2026-07-14T17:48:07.653Z',
    },
    driver: { dlNumber: 'D1234567', rating: 'rated', sr22: false },
  },
]

const meta = {
  title: 'clients/AddPolicyForm',
  component: AddPolicyForm,
  tags: ['autodocs'],
  args: {
    clientId: '155',
    client,
    carriers,
    existingVehicles,
    existingDrivers,
    onSubmit: fn(),
  },
} satisfies Meta<typeof AddPolicyForm>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const policyAddressGroup = within(canvas.getByRole('group', { name: /policy address/i }))
    await expect(policyAddressGroup.getByLabelText(/address line 1/i)).toHaveValue(
      client.physicalAddress1
    )
    await expect(canvas.getByRole('combobox', { name: /term/i })).toHaveTextContent(/6 months/i)
    await expect(canvas.getByRole('checkbox', { name: /doe, jane/i })).not.toBeChecked()
    await expect(canvas.getByRole('checkbox', { name: /doe, john/i })).not.toBeChecked()
  },
}

export const AddressSwap: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const policyAddressGroup = within(canvas.getByRole('group', { name: /policy address/i }))
    await userEvent.click(canvas.getByRole('button', { name: /use mailing/i }))
    await expect(policyAddressGroup.getByLabelText(/address line 1/i)).toHaveValue(
      client.mailingAddress1
    )
    await userEvent.click(canvas.getByRole('button', { name: /use physical/i }))
    await expect(policyAddressGroup.getByLabelText(/address line 1/i)).toHaveValue(
      client.physicalAddress1
    )
  },
}

export const TermUpdatesExpiration: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await fireEvent.change(canvas.getByLabelText(/effective date/i), {
      target: { value: '2026-01-15' },
    })
    await expect(canvas.getByLabelText(/expiration date/i)).toHaveValue('2026-07-15')

    await userEvent.click(canvas.getByRole('combobox', { name: /term/i }))
    await userEvent.click(await screen.findByRole('option', { name: /12 months/i }))
    await expect(canvas.getByLabelText(/expiration date/i)).toHaveValue('2027-01-15')
  },
}

export const CopyFromExistingVehicle: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /2018 honda accord/i }))
    await expect(canvas.getByLabelText(/^vin$/i)).toHaveValue('1HGCM82633A004352')
    await expect(canvas.getByLabelText(/^year$/i)).toHaveValue('2018')
    await expect(canvas.getByRole('combobox', { name: /collision/i })).toHaveTextContent('500')
  },
}

// New policies prefill BI and PD; every other coverage starts at "None".
export const DefaultCoverages: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('combobox', { name: /^bi$/i })).toHaveTextContent('30/60')
    await expect(canvas.getByRole('combobox', { name: /^pd$/i })).toHaveTextContent('15')
    await expect(canvas.getByRole('combobox', { name: /^um\/bi$/i })).toHaveTextContent(/none/i)
    await expect(canvas.getByRole('combobox', { name: /^um\/pd$/i })).toHaveTextContent(/none/i)
    await expect(canvas.getByRole('combobox', { name: /med pay/i })).toHaveTextContent(/none/i)
  },
}

export const ValidationErrors: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    // Checking a person without a drivers row no longer requires a DL number
    // - an agency may not have it on file yet.
    await userEvent.click(canvas.getByRole('checkbox', { name: /doe, jane/i }))
    await userEvent.click(canvas.getByRole('button', { name: /create policy/i }))
    await expect(await canvas.findByText(/carrier is required/i)).toBeInTheDocument()
    await expect(await canvas.findByText(/policy number is required/i)).toBeInTheDocument()
    await expect(canvas.queryByText(/dl number is required/i)).not.toBeInTheDocument()
    await expect(args.onSubmit).not.toHaveBeenCalled()
  },
}

export const SubmitFansOutCoverages: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)

    await userEvent.click(canvas.getByRole('combobox', { name: /carrier/i }))
    await userEvent.click(await screen.findByRole('option', { name: /acme insurance/i }))
    await userEvent.type(canvas.getByLabelText(/policy number/i), 'POL-123')
    await userEvent.click(canvas.getByRole('combobox', { name: /^bi$/i }))
    await userEvent.click(await screen.findByRole('option', { name: '100/300' }))

    await userEvent.click(await canvas.findByRole('button', { name: /2018 honda accord/i }))

    // Existing person without a drivers row: DL fields appear when checked.
    await userEvent.click(canvas.getByRole('checkbox', { name: /doe, jane/i }))
    await userEvent.type(await canvas.findByLabelText(/dl number/i), 'D999')
    // Existing person with a drivers row: no extra fields needed.
    await userEvent.click(canvas.getByRole('checkbox', { name: /doe, john/i }))

    await userEvent.click(canvas.getByRole('button', { name: /create policy/i }))

    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: '155',
        carrierId: '7',
        policyNumber: 'POL-123',
        vehicles: [
          expect.objectContaining({
            vin: '1HGCM82633A004352',
            year: 2018,
            coverageBi: '100/300',
            coveragePd: '15',
            coverageColl: '500',
          }),
        ],
        drivers: [
          expect.objectContaining({ kind: 'existing', personId: '229', dlNumber: 'D999' }),
          { kind: 'existing', personId: '230' },
        ],
      })
    )
  },
}

// A driver missing a DL number is a normal state (e.g. a prospect who
// hasn't provided one yet), not a submission error - the field is left
// blank and the driver is still submitted, just without a dlNumber key.
export const SubmitOmitsBlankDl: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)

    await userEvent.click(canvas.getByRole('combobox', { name: /carrier/i }))
    await userEvent.click(await screen.findByRole('option', { name: /acme insurance/i }))
    await userEvent.type(canvas.getByLabelText(/policy number/i), 'POL-124')

    // Existing person without a drivers row, DL left blank.
    await userEvent.click(canvas.getByRole('checkbox', { name: /doe, jane/i }))

    await userEvent.click(canvas.getByRole('button', { name: /create policy/i }))

    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        // Exact object (not objectContaining): asserts dlNumber is absent,
        // not just falsy.
        drivers: [{ kind: 'existing', personId: '229', rating: 'rated', sr22: false }],
      })
    )
  },
}

type Canvas = ReturnType<typeof within>

async function fillCarrierAndNumber(canvas: Canvas) {
  await userEvent.click(canvas.getByRole('combobox', { name: /carrier/i }))
  await userEvent.click(await screen.findByRole('option', { name: /acme insurance/i }))
  await userEvent.type(canvas.getByLabelText(/policy number/i), 'POL-200')
}

async function addVehicle(canvas: Canvas, vin: string, year: string) {
  await userEvent.click(canvas.getByRole('button', { name: /add vehicle/i }))
  await userEvent.type(canvas.getByLabelText(/^vin$/i), vin)
  await userEvent.type(canvas.getByLabelText(/^year$/i), year)
  await userEvent.type(canvas.getByLabelText(/^make$/i), 'Chevrolet')
  await userEvent.type(canvas.getByLabelText(/^model$/i), 'Corvette')
  await userEvent.type(canvas.getByLabelText(/garaging zip/i), '90210')
}

// Unticked, the checkbox leaves the standard rule in force: 17 characters.
export const ShortVinRejectedWithoutPre1981: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await fillCarrierAndNumber(canvas)
    await addVehicle(canvas, '194675S123456', '1967')
    await expect(
      canvas.getByRole('checkbox', { name: /this is a pre-1981 vehicle/i })
    ).not.toBeChecked()

    await userEvent.click(canvas.getByRole('button', { name: /create policy/i }))
    await expect(await canvas.findByText('A VIN is 17 characters')).toBeInTheDocument()
    await expect(args.onSubmit).not.toHaveBeenCalled()
  },
}

// VINs were not standardised to 17 characters before model year 1981.
export const Pre1981AcceptsShortVin: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await fillCarrierAndNumber(canvas)
    await addVehicle(canvas, '194675s123456', '1967')
    await userEvent.click(canvas.getByRole('checkbox', { name: /this is a pre-1981 vehicle/i }))

    await userEvent.click(canvas.getByRole('button', { name: /create policy/i }))
    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicles: [expect.objectContaining({ vin: '194675S123456', year: 1967, pre1981: true })],
      })
    )
  },
}

// The box can't be used to get a short VIN onto a modern vehicle.
export const Pre1981RejectsModernYear: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await fillCarrierAndNumber(canvas)
    await addVehicle(canvas, '194675S123456', '1985')
    await userEvent.click(canvas.getByRole('checkbox', { name: /this is a pre-1981 vehicle/i }))

    await userEvent.click(canvas.getByRole('button', { name: /create policy/i }))
    await expect(
      await canvas.findByText('Only a vehicle with a model year before 1981 can be marked pre-1981')
    ).toBeInTheDocument()
    await expect(args.onSubmit).not.toHaveBeenCalled()

    // Correcting the year clears the error without another submit.
    await userEvent.clear(canvas.getByLabelText(/^year$/i))
    await userEvent.type(canvas.getByLabelText(/^year$/i), '1967')
    await waitFor(() =>
      expect(canvas.queryByText(/can be marked pre-1981/i)).not.toBeInTheDocument()
    )
  },
}

export const ExpirationBeforeEffective: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await fillCarrierAndNumber(canvas)
    await fireEvent.change(canvas.getByLabelText(/effective date/i), {
      target: { value: '2026-01-15' },
    })
    await fireEvent.change(canvas.getByLabelText(/expiration date/i), {
      target: { value: '2026-01-15' },
    })

    await userEvent.click(canvas.getByRole('button', { name: /create policy/i }))
    await expect(
      await canvas.findByText('Expiration date must be after the effective date')
    ).toBeInTheDocument()
    await expect(args.onSubmit).not.toHaveBeenCalled()

    // Moving the effective date back clears the error on the other field.
    await fireEvent.change(canvas.getByLabelText(/effective date/i), {
      target: { value: '2025-07-15' },
    })
    await waitFor(() =>
      expect(canvas.queryByText(/must be after the effective date/i)).not.toBeInTheDocument()
    )
  },
}

// A policy stored before the date and VIN rules existed: its term is inverted
// and its vehicles carry a partial VIN and a short pre-1981 one.
const legacyPolicy: PolicyDetail = {
  id: '900',
  clientId: '155',
  carrierId: '7',
  policyNumber: 'POL-LEGACY',
  policyAddress1: '1 Ocean Ave, Sydney',
  policyAddress2: null,
  policyCity: null,
  policyState: null,
  policyZip: null,
  effectiveDate: '2026-06-01',
  expirationDate: '2026-01-01',
  status: 'active',
  createdAt: '2026-01-14T17:48:07.653Z',
  updatedAt: '2026-01-14T17:48:07.653Z',
  client: {
    id: '155',
    namedInsuredId: '229',
    secondNamedInsuredId: null,
    ...client,
    createdAt: '2026-01-14T17:48:07.653Z',
    updatedAt: '2026-01-14T17:48:07.653Z',
  },
  carrier: carriers[0],
  vehicles: [
    { ...existingVehicles[0], id: '601', vin: 'Short1', year: 2015 },
    { ...existingVehicles[0], id: '602', vin: '194675S123456', make: 'Chevrolet', year: 1967 },
  ],
  policyDrivers: [],
}

// Rules apply to what an edit changes, so saving a legacy policy untouched
// must go through, and a stored pre-1981 vehicle comes back with its box ticked.
export const LegacyPolicyStaysEditable: Story = {
  args: { initial: legacyPolicy, submitLabel: 'Save' },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const boxes = canvas.getAllByRole('checkbox', { name: /this is a pre-1981 vehicle/i })
    await expect(boxes[0]).not.toBeChecked()
    await expect(boxes[1]).toBeChecked()

    await userEvent.click(canvas.getByRole('button', { name: /^save$/i }))
    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        effectiveDate: '2026-06-01',
        expirationDate: '2026-01-01',
        vehicles: [
          expect.objectContaining({ vin: 'SHORT1', year: 2015 }),
          expect.objectContaining({ vin: '194675S123456', year: 1967, pre1981: true }),
        ],
      })
    )
  },
}

// ...but the rules do apply once the edit touches the date or the VIN.
export const LegacyPolicyChecksWhatChanges: Story = {
  args: { initial: legacyPolicy, submitLabel: 'Save' },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await fireEvent.change(canvas.getByLabelText(/expiration date/i), {
      target: { value: '2026-03-01' },
    })
    const vin = canvas.getAllByLabelText(/^vin$/i)[0]
    await userEvent.clear(vin)
    await userEvent.type(vin, 'SHORT2')

    await userEvent.click(canvas.getByRole('button', { name: /^save$/i }))
    await expect(
      await canvas.findByText('Expiration date must be after the effective date')
    ).toBeInTheDocument()
    await expect(await canvas.findByText('A VIN is 17 characters')).toBeInTheDocument()
    await expect(args.onSubmit).not.toHaveBeenCalled()
  },
}
