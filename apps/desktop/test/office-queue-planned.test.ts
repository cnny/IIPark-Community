import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { describe, it } from 'node:test'
import * as React from 'react'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_EMPLOYEE_AVATAR, type RosterEntry } from '../src/shared/company.js'
import type { EmployeeWorkItem, OfficeWorkItem } from '../src/shared/employees.js'
import { IIParkProvider, IIParkStore } from '../src/renderer/state/store.js'
import { languageClient } from '../src/renderer/state/i18n.js'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) {
      return { url: 'data:text/javascript,export%20default%20%7B%7D', shortCircuit: true }
    }
    return nextResolve(specifier, context)
  }
})

;(globalThis as unknown as { React: typeof React }).React = React

const { OfficeQueue, OFFICE_QUEUE_GROUPS, officeQueueGroupKey } = await import(
  '../src/renderer/components/OfficeQueue.js'
)
const { WorkItemMeta, attachmentLabel } = await import(
  '../src/renderer/components/SessionModal.js'
)
const { resolveReplyTask } = await import(
  '../src/renderer/components/EmployeeChatModal.js'
)
const { deliveryReplyFor } = await import(
  '../src/renderer/components/DeliveryButton.js'
)

function makeRosterMember(botId = 'bot-1', name = 'Mina'): RosterEntry {
  return {
    botId,
    name,
    title: 'Frontend Engineer',
    avatar: structuredClone(DEFAULT_EMPLOYEE_AVATAR),
    deskProps: [],
    studioId: 's001',
    retired: false,
    stats: { praised: 0, revised: 0, delivered: 0 },
    soulBytes: 0,
    memoryBytes: 0
  }
}

function makeWorkItem(overrides: Partial<EmployeeWorkItem> = {}): EmployeeWorkItem {
  const now = new Date().toISOString()
  return {
    id: 'item-1',
    title: 'Deliver release checklist',
    doneMeans: 'Checklist signed off',
    status: 'done',
    workerIds: [],
    links: [],
    questions: [],
    comments: [],
    createdAt: now,
    updatedAt: now,
    version: 2,
    delivery: { count: 1, at: now },
    anchorMessageId: 'msg-1',
    ...overrides
  }
}

describe('OfficeQueue planned group & WorkItem metadata UI', () => {
  it('registers planned group in OFFICE_QUEUE_GROUPS and renders planned + owner-assigned items', () => {
    const plannedGroup = OFFICE_QUEUE_GROUPS.find(g => g.key === 'planned')
    assert.ok(plannedGroup, 'planned group must exist in OFFICE_QUEUE_GROUPS')
    assert.equal(plannedGroup.label, 'work.pending')

    assert.equal(officeQueueGroupKey({ status: 'planned' }), 'planned')
    assert.equal(officeQueueGroupKey({ status: 'in_progress' }), 'in_progress')
    assert.equal(officeQueueGroupKey({ status: 'done' }), 'done')
    assert.equal(officeQueueGroupKey({ status: 'done', acceptedAt: '2026-05-01T10:00:00.000Z' }), 'completed')
    assert.equal(officeQueueGroupKey({ status: 'done', archivedAt: '2026-05-01T10:00:00.000Z' }), 'archived')

    const now = new Date().toISOString()
    const plannedItem: OfficeWorkItem = {
      id: 'item-planned-1',
      sessionId: 'chat-1',
      botId: 'bot-1',
      title: 'Planned roadmap audit',
      status: 'planned',
      assignedTo: 'owner',
      version: 1,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
      preview: 'Ready to kick off after v1',
      questionCount: 0
    }

    const { t } = languageClient.getSnapshot()
    const store = new IIParkStore('personal')
    const html = renderToStaticMarkup(
      h(
        IIParkProvider,
        { store, connect: false },
        h(OfficeQueue, {
          queue: [],
          roster: [makeRosterMember('bot-1', 'Mina')],
          initialWork: [plannedItem],
          onSelect: () => {},
          onOpenTask: () => {},
          onClose: () => {}
        })
      )
    )

    assert.match(html, /data-status="planned"/)
    assert.ok(html.includes(t('work.pending')), 'must render planned group label')
    assert.match(html, /Planned roadmap audit/)
    assert.ok(html.includes(`<small class="gold">${t('work.you')}</small>`), 'must render owner badge')

    const css = readFileSync(new URL('../src/renderer/styles/iipark.css', import.meta.url), 'utf8')
    assert.match(css, /\.work-state\.is-planned/)
  })

  it('renders assignedTo, reassignedFrom provenance, and attachments in SessionModal WorkItemMeta', () => {
    assert.equal(attachmentLabel('/workspace/docs/report.md'), 'report.md')
    assert.equal(attachmentLabel('C:\\repo\\logs\\trace.log'), 'trace.log')

    const { t } = languageClient.getSnapshot()
    const item = makeWorkItem({
      status: 'in_progress',
      assignedTo: 'owner',
      reassignedFrom: {
        botId: 'bot-2',
        botName: 'Hazel',
        chatId: 'chat-prev',
        at: '2026-05-01T11:30:00.000Z',
        note: 'Needs owner sign-off'
      },
      attachments: ['/workspace/docs/audit.md', '/workspace/out/diff.patch']
    })

    const html = renderToStaticMarkup(h(WorkItemMeta, { item }))
    assert.match(html, /work-owner-badge/)
    assert.ok(html.includes(t('work.you')), 'must render owner badge label')
    assert.match(html, /work-reassigned/)
    assert.match(html, /Hazel/)
    assert.match(html, /Needs owner sign-off/)
    assert.match(html, /work-attachments/)
    assert.ok(html.includes(t('workspace.files')), 'must render files label')
    assert.match(html, /audit\.md/)
    assert.match(html, /diff\.patch/)
    assert.match(html, /title="\/workspace\/docs\/audit\.md"/)
  })
})

describe('EmployeeChatModal active delivery reply resolution', () => {
  it('keeps attaching deliveryReply for a single unaccepted delivery after clarifying Q&A turns', () => {
    const delivered = makeWorkItem({
      id: 'item-delivered',
      version: 3,
      anchorMessageId: 'msg-delivery'
    })

    // Turn 1: anchored directly to last assistant message
    const turn1 = resolveReplyTask([delivered], [
      { id: 'msg-u1', role: 'user' },
      { id: 'msg-delivery', role: 'assistant' }
    ])
    assert.equal(turn1?.id, 'item-delivered')
    assert.deepEqual(deliveryReplyFor(turn1), { itemId: 'item-delivered', version: 3 })

    // Turn 2/3: clarifying Q&A occurred after delivery -> sole unaccepted delivery STILL resolves
    const afterQa = resolveReplyTask([delivered], [
      { id: 'msg-u1', role: 'user' },
      { id: 'msg-delivery', role: 'assistant' },
      { id: 'msg-u2', role: 'user' },
      { id: 'msg-qa-reply', role: 'assistant' }
    ])
    assert.equal(afterQa?.id, 'item-delivered')
    assert.deepEqual(deliveryReplyFor(afterQa), { itemId: 'item-delivered', version: 3 })

    // Ambiguous: two unaccepted deliveries and neither is uniquely anchored to last message -> undefined
    const secondDelivered = makeWorkItem({
      id: 'item-delivered-2',
      version: 1,
      anchorMessageId: 'msg-delivery-2'
    })
    const ambiguous = resolveReplyTask([delivered, secondDelivered], [
      { id: 'msg-delivery', role: 'assistant' },
      { id: 'msg-delivery-2', role: 'assistant' },
      { id: 'msg-qa-reply', role: 'assistant' }
    ])
    assert.equal(ambiguous, undefined)

    // Anchored tie-breaker: when last assistant message uniquely anchors item-delivered-2 -> resolves it
    const anchoredSecond = resolveReplyTask([delivered, secondDelivered], [
      { id: 'msg-delivery', role: 'assistant' },
      { id: 'msg-delivery-2', role: 'assistant' }
    ])
    assert.equal(anchoredSecond?.id, 'item-delivered-2')

    // Explicit targetId always selects the requested item
    const explicit = resolveReplyTask([delivered, secondDelivered], [], 'item-delivered')
    assert.equal(explicit?.id, 'item-delivered')

    // Already accepted or archived delivery does not attach deliveryReply
    const accepted = makeWorkItem({ id: 'item-acc', acceptedAt: '2026-05-01T12:00:00.000Z' })
    const inProgress = makeWorkItem({ id: 'item-open', status: 'in_progress', delivery: undefined })
    assert.equal(resolveReplyTask([accepted, inProgress], [{ id: 'msg-1', role: 'assistant' }]), undefined)
  })
})
