import { z } from 'zod'
import type { ApprovalFormField, ApprovalFormValues } from '../../shared/types.js'

// Standard MCP elicitation only. Never pass defaults, _meta or submitted values
// to the message store. Unknown constraints must not silently become optional.
const labels = z.object({ title: z.string().optional(), description: z.string().optional(), _meta: z.unknown().optional() })
const names = z.array(z.string()).min(1)
const choice = labels.extend({ const: z.string(), title: z.string() }).strict()
const choices = z.array(choice).min(1)
function option(o: z.infer<typeof choice>) {
  const meta = z.object({ '_claude/askUserQuestionOption': z.object({ preview: z.string() }) }).safeParse(o._meta)
  return { value: o.const, label: o.description ? o.title + ' · ' + o.description : o.title,
    ...(meta.success ? { preview: meta.data['_claude/askUserQuestionOption'].preview } : {}) }
}
const size = z.number().int().nonnegative().optional()
const schema = z.object({
  $schema: z.string().optional(),
  _meta: z.unknown().optional(),
  type: z.literal('object'),
  required: z.array(z.string()).optional(),
  properties: z.record(z.union([
    labels.extend({
      type: z.literal('string'), default: z.string().optional(),
      enum: names.optional(), enumNames: names.optional(), oneOf: choices.optional(),
      minLength: size, maxLength: size,
      format: z.enum(['email', 'uri', 'date', 'date-time']).optional()
    }).strict(),
    labels.extend({
      type: z.enum(['integer', 'number']), default: z.number().optional(),
      minimum: z.number().finite().optional(), maximum: z.number().finite().optional()
    }).strict(),
    labels.extend({ type: z.literal('boolean'), default: z.boolean().optional() }).strict(),
    labels.extend({
      type: z.literal('array'), minItems: size, maxItems: size, default: z.array(z.string()).optional(),
      items: z.union([
        z.object({ type: z.literal('string'), enum: names }).strict(),
        z.object({ anyOf: choices }).strict()
      ])
    }).strict()
  ]))
}).strict()

export function codexFormFields(raw: unknown): ApprovalFormField[] | null {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) return null
  const { properties, required = [] } = parsed.data
  if (required.some(key => !Object.hasOwn(properties, key))) return null
  const fields: ApprovalFormField[] = []
  for (const [name, spec] of Object.entries(properties)) {
    if (!name || ['__proto__', 'constructor', 'prototype'].includes(name)) return null
    const field: ApprovalFormField = {
      name, label: spec.title || name, description: spec.description,
      required: required.includes(name), type: spec.type
    }
    if (spec.type === 'integer' || spec.type === 'number') {
      field.min = spec.minimum
      field.max = spec.maximum
    } else if (spec.type === 'string') {
      if (spec.enum && spec.oneOf || spec.enumNames && spec.enumNames.length !== spec.enum?.length) return null
      field.minLength = spec.minLength
      field.maxLength = spec.maxLength
      field.format = spec.format
      field.options = spec.oneOf?.map(option) ??
        spec.enum?.map((value, i) => ({ value, label: spec.enumNames?.[i] ?? value }))
    } else if (spec.type === 'array') {
      field.min = spec.minItems
      field.max = spec.maxItems
      field.options = 'enum' in spec.items
        ? spec.items.enum.map(value => ({ value, label: value }))
        : spec.items.anyOf.map(option)
    }
    if (field.min != null && field.max != null && field.min > field.max ||
        field.minLength != null && field.maxLength != null && field.minLength > field.maxLength) return null
    fields.push(field)
  }
  return fields
}

// Revalidate the IPC payload against the original pending request in main.
export function codexFormContent(fields: ApprovalFormField[], values?: ApprovalFormValues): ApprovalFormValues | null {
  if (!values || typeof values !== 'object' || Array.isArray(values) ||
      Object.keys(values).some(k => !fields.some(f => f.name === k))) return null
  const valid: ApprovalFormValues = {}
  for (const field of fields) {
    const value = Object.hasOwn(values, field.name) ? values[field.name] : undefined
    if (value == null) {
      if (field.required) return null
      continue
    }
    if (field.type === 'boolean') {
      if (typeof value !== 'boolean') return null
    } else if (field.type === 'string') {
      if (typeof value !== 'string' || (field.options && !field.options.some(o => o.value === value))) return null
      const length = [...value].length
      if (length < (field.minLength ?? 0) || length > (field.maxLength ?? Infinity)) return null
      if (field.format === 'email' && !z.string().email().safeParse(value).success ||
          field.format === 'uri' && !z.string().url().safeParse(value).success ||
          field.format === 'date' && !z.string().date().safeParse(value).success ||
          field.format === 'date-time' && !z.string().datetime({ offset: true }).safeParse(value).success) return null
    } else if (field.type === 'array') {
      if (!Array.isArray(value) || new Set(value).size !== value.length ||
          value.length < (field.min ?? 0) || value.length > (field.max ?? Infinity) ||
          !value.every(v => field.options?.some(o => o.value === v))) return null
    } else if (typeof value !== 'number' || !Number.isFinite(value) ||
        (field.type === 'integer' && !Number.isSafeInteger(value)) ||
        value < (field.min ?? -Infinity) || value > (field.max ?? Infinity)) return null
    valid[field.name] = value
  }
  return valid
}
