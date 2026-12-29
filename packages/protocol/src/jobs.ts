import { z } from 'zod';
import {
  AgentKindSchema,
  HttpUrlSchema,
  IdSchema,
  IsoDateTimeSchema,
  SKILL_SLUG_REGEX,
} from './common.js';
import { CanonicalRunEventSchema } from './events.js';
import { SessionModeSchema } from './sessions.js';

export const AGENT_TURN_PROMPT_MAX_CHARS = 512 * 1024;
export const WORKSPACE_PATH_MAX_LENGTH = 4096;
export const EXTERNAL_SESSION_REF_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const NO_CONTROL_CHARS_RE = /^[^\x00-\x1f\x7f]*$/;

export const ExternalSessionRefSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(
    EXTERNAL_SESSION_REF_REGEX,
    'externalSessionRef must start with an alphanumeric character and contain only A-Za-z0-9._-',
  )
  .refine((value) => !value.includes('..'), {
    message: 'externalSessionRef must not contain ".."',
  });

export const DispatchJobTypeSchema = z.enum(['agent_turn']);
export type DispatchJobType = z.infer<typeof DispatchJobTypeSchema>;

export const DispatchJobStatusSchema = z.enum([
  'queued',
  'leased',
  'running',
  'completed',
  'failed',
  'cancelled',
]);
export type DispatchJobStatus = z.infer<typeof DispatchJobStatusSchema>;

export const MandatorySkillRefSchema = z.object({
  id: IdSchema,
  slug: z.string().regex(SKILL_SLUG_REGEX),
  name: z.string().min(1).max(200),
  version: z.number().int().positive(),
  contentHash: z.string().min(1).max(128),
  bundleHash: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
});
export type MandatorySkillRef = z.infer<typeof MandatorySkillRefSchema>;

export const AgentTurnJobPayloadSchema = z.object({
  runId: IdSchema,
  sessionId: IdSchema,
  teamId: IdSchema,
  taskId: IdSchema.nullable().optional(),
  requirementId: IdSchema.nullable().optional(),
  requirementStageId: IdSchema.nullable().optional(),
  projectId: IdSchema.nullable().optional(),
  departmentId: IdSchema.nullable().optional(),
  requestedByUserId: IdSchema.nullable().optional(),
  agentKind: AgentKindSchema,
  workspacePath: z
    .string()
    .min(1)
    .max(WORKSPACE_PATH_MAX_LENGTH)
    .regex(NO_CONTROL_CHARS_RE, 'workspacePath must not contain control characters'),
  workspaceExplicit: z.boolean().optional(),
  externalSessionRef: ExternalSessionRefSchema.nullable().optional(),
  sessionMode: SessionModeSchema,
  prompt: z.string().min(1).max(AGENT_TURN_PROMPT_MAX_CHARS),
  mandatorySkills: z.array(MandatorySkillRefSchema).max(50).default([]),
  stageName: z.string().max(200).nullable().optional(),
  mcpGatewayUrl: HttpUrlSchema,
  mcpAuthToken: z
    .string()
    .min(1)
    .max(4096)
    .regex(NO_CONTROL_CHARS_RE, 'mcpAuthToken must not contain control characters'),
  privateKnowledgeAllowed: z.boolean().default(false),
});
export type AgentTurnJobPayload = z.infer<typeof AgentTurnJobPayloadSchema>;

const DispatchJobBaseSchema = z.object({
  id: IdSchema,
  teamId: IdSchema,
  nodeId: IdSchema,
  status: DispatchJobStatusSchema,
  leaseToken: z.string().min(1).max(512).nullable().optional(),
  leaseExpiresAt: IsoDateTimeSchema.nullable().optional(),
  attempts: z.number().int().nonnegative().max(100).default(0),
  maxAttempts: z.number().int().positive().max(100).default(3),
  result: z.record(z.unknown()).nullable().optional(),
  errorMessage: z.string().max(16_384).nullable().optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const AgentTurnDispatchJobSchema = DispatchJobBaseSchema.extend({
  type: z.literal('agent_turn'),
  payload: AgentTurnJobPayloadSchema,
});
export type AgentTurnDispatchJob = z.infer<typeof AgentTurnDispatchJobSchema>;

export const DispatchJobSchema = AgentTurnDispatchJobSchema;
export type DispatchJob = AgentTurnDispatchJob;

export const LeaseJobsRequestSchema = z.object({
  maxJobs: z.number().int().min(1).max(5).default(1),
  jobTypes: z.array(DispatchJobTypeSchema).optional(),
  leaseDurationSeconds: z.number().int().min(15).max(600).default(60),
});
export type LeaseJobsRequest = z.infer<typeof LeaseJobsRequestSchema>;

export const LeaseJobsResponseSchema = z.object({
  jobs: z.array(DispatchJobSchema),
});
export type LeaseJobsResponse = z.infer<typeof LeaseJobsResponseSchema>;

export const RenewJobLeaseRequestSchema = z.object({
  leaseToken: z.string().min(1).max(512),
  extendSeconds: z.number().int().min(15).max(600).default(60),
});
export type RenewJobLeaseRequest = z.infer<typeof RenewJobLeaseRequestSchema>;

export const RenewJobLeaseResponseSchema = z.object({
  ok: z.literal(true),
  leaseExpiresAt: IsoDateTimeSchema,
});
export type RenewJobLeaseResponse = z.infer<typeof RenewJobLeaseResponseSchema>;

export const JobEventBatchRequestSchema = z.object({
  leaseToken: z.string().min(1).max(512),
  events: z.array(CanonicalRunEventSchema).min(1).max(200),
});
export type JobEventBatchRequest = z.infer<typeof JobEventBatchRequestSchema>;

export const JobEventBatchResponseSchema = z.object({
  ok: z.literal(true),
  acceptedCount: z.number().int().nonnegative(),
});
export type JobEventBatchResponse = z.infer<typeof JobEventBatchResponseSchema>;

export const CompleteJobRequestSchema = z.object({
  leaseToken: z.string().min(1).max(512),
  result: z.record(z.unknown()).optional(),
});
export type CompleteJobRequest = z.infer<typeof CompleteJobRequestSchema>;

export const FailJobRequestSchema = z.object({
  leaseToken: z.string().min(1).max(512),
  error: z.string().min(1).max(16_384),
  retryable: z.boolean().default(false),
});
export type FailJobRequest = z.infer<typeof FailJobRequestSchema>;
