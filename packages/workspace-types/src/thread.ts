import { z } from 'zod';

/** One multiple-choice clarifying question — mirrors the SDK `AskUserQuestion` input. */
export const clarificationQuestionSchema = z.object({
  question: z.string(),
  /** Short chip label; also the key the chosen answer is returned under. */
  header: z.string(),
  multiSelect: z.boolean().optional(),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })).default([]),
});
export type ClarificationQuestion = z.infer<typeof clarificationQuestionSchema>;
