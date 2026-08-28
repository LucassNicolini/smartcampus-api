import type { MetricAggregation, MetricChartType, MetricValueType } from '@prisma/client'

export type DefaultMetricTemplate = {
  slug: string
  name: string
  description: string
  unit: string
  valueType: MetricValueType
  aggregation: MetricAggregation
  chartType: MetricChartType
  colorHex: string
}

export const defaultMetricTemplates: DefaultMetricTemplate[] = [
  {
    slug: 'rainfall',
    name: 'Rainfall',
    description: 'Volume of rain collected by the sensor',
    unit: 'mm',
    valueType: 'NUMBER',
    aggregation: 'SUM',
    chartType: 'BAR',
    colorHex: '#0284c7',
  },
  {
    slug: 'electricity-consumption',
    name: 'Electricity consumption',
    description: 'Electric energy consumed in the measured period',
    unit: 'kWh',
    valueType: 'NUMBER',
    aggregation: 'SUM',
    chartType: 'AREA',
    colorHex: '#f59e0b',
  },
  {
    slug: 'energy-generation',
    name: 'Energy generation',
    description: 'Energy produced by renewable sources',
    unit: 'kWh',
    valueType: 'NUMBER',
    aggregation: 'SUM',
    chartType: 'AREA',
    colorHex: '#84cc16',
  },
  {
    slug: 'wind-speed',
    name: 'Wind speed',
    description: 'Average wind speed measured by the station',
    unit: 'm/s',
    valueType: 'NUMBER',
    aggregation: 'AVG',
    chartType: 'LINE',
    colorHex: '#14b8a6',
  },
  {
    slug: 'temperature',
    name: 'Temperature',
    description: 'Ambient temperature',
    unit: 'C',
    valueType: 'NUMBER',
    aggregation: 'AVG',
    chartType: 'LINE',
    colorHex: '#ef4444',
  },
  {
    slug: 'air-humidity',
    name: 'Air humidity',
    description: 'Relative air humidity',
    unit: '%',
    valueType: 'NUMBER',
    aggregation: 'AVG',
    chartType: 'LINE',
    colorHex: '#38bdf8',
  },
  {
    slug: 'water-consumption',
    name: 'Water consumption',
    description: 'Volume of water consumed in the period',
    unit: 'm3',
    valueType: 'NUMBER',
    aggregation: 'SUM',
    chartType: 'BAR',
    colorHex: '#3b82f6',
  },
  {
    slug: 'recycled-waste',
    name: 'Recycled waste',
    description: 'Weight of waste sent to recycling',
    unit: 'kg',
    valueType: 'NUMBER',
    aggregation: 'SUM',
    chartType: 'BAR',
    colorHex: '#22c55e',
  },
  {
    slug: 'electronic-waste',
    name: 'Electronic waste',
    description: 'Weight of electronic waste collected',
    unit: 'kg',
    valueType: 'NUMBER',
    aggregation: 'SUM',
    chartType: 'BAR',
    colorHex: '#8b5cf6',
  },
  {
    slug: 'co2-avoided',
    name: 'CO2 avoided',
    description: 'Estimated carbon emissions avoided',
    unit: 'kgCO2e',
    valueType: 'NUMBER',
    aggregation: 'SUM',
    chartType: 'AREA',
    colorHex: '#64748b',
  },
  {
    slug: 'participants',
    name: 'Participants',
    description: 'People involved in the action',
    unit: 'people',
    valueType: 'INTEGER',
    aggregation: 'SUM',
    chartType: 'BAR',
    colorHex: '#d946ef',
  },
  {
    slug: 'trees-planted',
    name: 'Trees planted',
    description: 'Number of seedlings planted',
    unit: 'units',
    valueType: 'INTEGER',
    aggregation: 'SUM',
    chartType: 'BAR',
    colorHex: '#16a34a',
  },
]
