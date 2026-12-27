import type { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'

// Images are native tool content, separate from the text receipt and public history.
export type OfficeToolResult = string | { text: string; imageUrl: string }
type OfficeToolReturn = OfficeToolResult | Promise<OfficeToolResult>

/** An action is staged in the caller's turn, never parsed out of the public reply. */
export interface OfficeTurnTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run: (args: unknown) => OfficeToolReturn
}

export function officeTool<S extends z.AnyZodObject>(
  name: string, description: string, schema: S, run: (args: z.output<S>) => OfficeToolReturn
): OfficeTurnTool {
  const { $schema, ...inputSchema } = zodToJsonSchema(schema, { $refStrategy: 'none' })
  return { name, description, inputSchema, run: args => run(schema.parse(args)) }
}

export function callOfficeTool(tools: OfficeTurnTool[], name: unknown, args: unknown): OfficeToolReturn {
  const tool = tools.find(t => t.name === name)
  if (!tool) throw new Error('This action is not available for this turn.')
  return tool.run(args)
}
