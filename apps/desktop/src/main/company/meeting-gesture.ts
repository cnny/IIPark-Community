import { z } from 'zod'

export const discussionBody = z.object({
  eyes: z.enum(['open', 'closed']).optional(),
  pose: z.enum(['sit','stand','lean','rest','raise','clap','wave','point','nod','shake','cover','write']).optional(),
  expression: z.enum(['neutral','happy','surprised','confused','nervous','angry','proud','shy']).optional(),
  lookAt: z.string().trim().max(96).optional()
})
