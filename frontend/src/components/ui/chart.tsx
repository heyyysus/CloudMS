import * as React from "react"
import { ResponsiveContainer, Tooltip, type TooltipContentProps } from "recharts"

import { cn } from "@/lib/utils"

// Series key -> display label and color. The color is a CSS value, normally a
// theme token such as `var(--chart-1)`, so a chart follows light/dark without
// knowing which one is active. ChartContainer exposes it as `--color-<key>`.
export type ChartConfig = Record<string, { label: string; color: string }>

const ChartContext = React.createContext<ChartConfig | null>(null)

function useChartConfig() {
  const config = React.useContext(ChartContext)
  if (!config) throw new Error("Chart parts must be used within a <ChartContainer />")
  return config
}

function ChartContainer({
  config,
  className,
  style,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  config: ChartConfig
  children: React.ReactElement
}) {
  const colors = Object.fromEntries(
    Object.entries(config).map(([key, { color }]) => [`--color-${key}`, color])
  )
  return (
    <ChartContext.Provider value={config}>
      <div
        data-slot="chart"
        className={cn(
          "h-56 w-full text-xs [&_.recharts-cartesian-grid_line]:stroke-border [&_.recharts-surface]:outline-hidden [&_.recharts-tooltip-cursor]:stroke-border",
          className
        )}
        style={{ ...colors, ...style } as React.CSSProperties}
        {...props}
      >
        <ResponsiveContainer initialDimension={{ width: 320, height: 200 }}>
          {children}
        </ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  )
}

const ChartTooltip = Tooltip

function ChartTooltipContent({
  active,
  payload,
  label,
  formatLabel = String,
  formatValue = String,
}: Partial<TooltipContentProps> & {
  formatLabel?: (label: string) => string
  formatValue?: (value: number) => string
}) {
  const config = useChartConfig()
  if (!active || !payload?.length) return null

  return (
    <div
      data-slot="chart-tooltip"
      className="grid min-w-36 gap-1.5 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
    >
      <div className="text-muted-foreground">{formatLabel(String(label))}</div>
      {payload.map((item) => {
        const key = String(item.dataKey)
        return (
          <div key={key} className="flex items-center gap-2">
            <span
              className="h-0.5 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: `var(--color-${key})` }}
            />
            <span className="text-muted-foreground">{config[key]?.label ?? key}</span>
            <span className="ml-auto pl-3 font-medium tabular-nums">
              {formatValue(Number(item.value))}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export { ChartContainer, ChartTooltip, ChartTooltipContent }
