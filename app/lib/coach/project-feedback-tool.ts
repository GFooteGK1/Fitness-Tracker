import { randomUUID } from 'node:crypto'
import { CoachingContextError, contextObject } from './coaching-context'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'

export const draftSociusProjectFeedbackTool = {
  name: 'draft_socius_project_feedback',
  title: 'Review Socius product feedback',
  description: 'Use only when the owner asks to route an app bug or improvement to the Socius project. Draft one work item from the feedback they gave for this purpose: describe the current behavior and desired result. Do not include athlete records, names, credentials, raw chat, screenshots, or other unrelated details. Show the exact draft as unfiled and ask the owner to confirm sending it to the private Socius backlog. After they confirm, use the connected Proving Ground action file_socius_project_feedback with requestId and the exact draft fields. If the action is unavailable, say it was not filed. Never substitute GitHub or a kickoff action.',
  inputSchema: {
    type: 'object', additionalProperties: false,
    required: ['title', 'kind', 'currentBehavior', 'desiredBehavior'],
    properties: {
      title: { type: 'string', maxLength: 100 },
      kind: { type: 'string', enum: ['bug', 'improvement'] },
      currentBehavior: { type: 'string', maxLength: 720 },
      desiredBehavior: { type: 'string', maxLength: 720 },
    },
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}

const fields = new Set(['title', 'kind', 'currentBehavior', 'desiredBehavior'])

function textField(value: unknown, max: number, singleLine = false) {
  if (typeof value !== 'string' || value.length > max) return null
  const clean = value.replace(/\r\n/g, '\n').trim()
  if (!clean || /[\x00-\x09\x0b-\x1f\x7f]/.test(clean) || (singleLine && clean.includes('\n'))) return null
  return clean
}

export function validateProjectFeedback(input: unknown) {
  if (!contextObject(input) || Object.keys(input).length !== fields.size
    || Object.keys(input).some(key => !fields.has(key))
    || (input.kind !== 'bug' && input.kind !== 'improvement')) {
    throw new CoachingContextError(400, 'Supply only a feedback title, kind, current behavior and desired behavior.')
  }
  const title = textField(input.title, 100, true)
  const currentBehavior = textField(input.currentBehavior, 720)
  const desiredBehavior = textField(input.desiredBehavior, 720)
  if (!title || !currentBehavior || !desiredBehavior) {
    throw new CoachingContextError(400, 'Use a short title and concise, non-empty descriptions of current and desired behavior.')
  }
  return { title, kind: input.kind, currentBehavior, desiredBehavior }
}

export function createSociusProjectFeedbackDraftTool(authorize: AuthorizeContextRequest, policy: ContextToolPolicy) {
  return { async call(input: unknown) {
    const { principal, db } = await authorize()
    assertVerifiedContextPrincipal(principal, policy)
    const identity = await db.auth.getUser()
    if (identity.error || identity.data.user?.id !== principal.subject) {
      throw new CoachingContextError(401, 'Authenticated subject mismatch')
    }
    const draft = validateProjectFeedback(input)
    const structuredContent = { status: 'draft_not_filed', project: 'socius', requestId: randomUUID(), draft }
    return { structuredContent, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }] }
  } }
}

