import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_EVENT_TYPES,
  AI_RELEVANT_EVENTS,
  AUDITED_EVENTS,
  EVENT_CATALOG,
  buildActivityEvent,
  coalesceKey,
  isActivityEventType,
  renderEventMessage,
  routeEvent,
} from '../src/events/index.js';

const base = {
  source: 'web' as const,
  organizationId: 'org_aaaaaaaaaaaaaaaaaaaaaaaa',
  workspaceId: 'wsp_bbbbbbbbbbbbbbbbbbbbbbbb',
  playgroundId: 'pgd_cccccccccccccccccccccccc',
  actor: { id: 'usr_dddddddddddddddddddddddd', name: 'Rahul' },
};

describe('event catalogue', () => {
  it('has a definition for every declared type', () => {
    for (const type of ACTIVITY_EVENT_TYPES) {
      expect(EVENT_CATALOG[type], `missing definition for ${type}`).toBeDefined();
      expect(EVENT_CATALOG[type].template.length).toBeGreaterThan(0);
    }
  });

  it('has no duplicate event types', () => {
    expect(new Set(ACTIVITY_EVENT_TYPES).size).toBe(ACTIVITY_EVENT_TYPES.length);
  });

  it('never persists an event that is also audited without persisting', () => {
    for (const type of AUDITED_EVENTS) {
      expect(EVENT_CATALOG[type].persist, `${type} is audited but not persisted`).toBe(true);
    }
  });

  it('does not permanently store high-frequency ephemeral signals', () => {
    // §28: cursor movement and similar must never reach the activity table.
    // The catalogue simply must not contain such a type.
    const forbidden = ['CURSOR_MOVED', 'POINTER_MOVED', 'VIEWPORT_CHANGED', 'SELECTION_CHANGED'];
    for (const type of forbidden) {
      expect(isActivityEventType(type)).toBe(false);
    }
  });

  it('keeps noisy edit events out of the live feed but inside the AI stream', () => {
    for (const type of ['OBJECT_UPDATED', 'DOCUMENT_UPDATED', 'CODE_FILE_UPDATED'] as const) {
      expect(EVENT_CATALOG[type].feed).toBe(false);
      expect(EVENT_CATALOG[type].ai).toBe(true);
      expect(EVENT_CATALOG[type].coalesceMs).toBeGreaterThan(0);
    }
  });

  it('marks the cheating-detection signals as AI relevant', () => {
    // The AutoCAD example in §78 depends on these three reaching the analyser.
    for (const type of ['FILE_IMPORTED', 'OBJECT_CREATED', 'ASSIGNMENT_SUBMITTED'] as const) {
      expect(AI_RELEVANT_EVENTS).toContain(type);
    }
  });

  it('audits every permission and membership change', () => {
    for (const type of [
      'MEMBER_REMOVED',
      'MEMBER_ROLE_CHANGED',
      'PERMISSION_CHANGED',
      'PRESENTER_STARTED',
      'EDITING_MODE_CHANGED',
    ] as const) {
      expect(EVENT_CATALOG[type].audit, `${type} must be audited`).toBe(true);
    }
  });
});

describe('buildActivityEvent', () => {
  it('derives category and severity from the catalogue', () => {
    const event = buildActivityEvent({
      ...base,
      type: 'FILE_IMPORTED',
      target: { type: 'file', id: 'fil_eeeeeeeeeeeeeeeeeeeeeeee', label: 'structure.dwg' },
    });
    expect(event.category).toBe('files');
    expect(event.severity).toBe('notice');
    expect(event.id.startsWith('act_')).toBe(true);
    expect(new Date(event.occurredAt).toString()).not.toBe('Invalid Date');
  });

  it('rejects an unknown event type', () => {
    expect(() =>
      // @ts-expect-error deliberately invalid
      buildActivityEvent({ ...base, type: 'NOT_A_REAL_EVENT' }),
    ).toThrow(/Unknown activity event type/);
  });

  it('defaults metadata to an empty object', () => {
    const event = buildActivityEvent({ ...base, type: 'USER_JOINED' });
    expect(event.metadata).toEqual({});
    expect(event.previousState).toBeNull();
  });
});

describe('renderEventMessage', () => {
  it('renders the §27 feed examples', () => {
    const uploaded = buildActivityEvent({
      ...base,
      actor: { id: 'usr_1', name: 'Priya' },
      type: 'FILE_UPLOADED',
      target: { type: 'file', id: 'fil_1', label: 'structure.dwg' },
    });
    expect(renderEventMessage(uploaded)).toBe('Priya uploaded structure.dwg');

    const comment = buildActivityEvent({
      ...base,
      actor: { id: 'usr_2', name: 'Neha' },
      type: 'COMMENT_CREATED',
    });
    expect(renderEventMessage(comment)).toBe('Neha added a comment');
  });

  it('falls back to a readable label when the target has no name', () => {
    const event = buildActivityEvent({
      ...base,
      type: 'OBJECT_CREATED',
      target: { type: 'object', id: 'obj_1' },
    });
    expect(renderEventMessage(event)).toBe('Rahul created an object');
  });

  it('falls back to "Someone" for system-generated events', () => {
    const event = buildActivityEvent({ ...base, actor: null, type: 'USER_JOINED' });
    expect(renderEventMessage(event)).toBe('Someone joined the playground');
  });
});

describe('routing', () => {
  it('routes an AI alert to audit but not to the AI analyser (no feedback loop)', () => {
    const event = buildActivityEvent({
      ...base,
      type: 'AI_ALERT_CREATED',
      target: { type: 'user', id: 'usr_9', label: 'Aman' },
    });
    const routing = routeEvent(event);
    expect(routing.audit).toBe(true);
    expect(routing.ai).toBe(false);
  });

  it('produces a stable coalescing key for collapsible events', () => {
    const make = () =>
      buildActivityEvent({
        ...base,
        type: 'OBJECT_UPDATED',
        target: { type: 'object', id: 'obj_42' },
      });
    expect(coalesceKey(make())).toBe(coalesceKey(make()));
    expect(coalesceKey(make())).toBe('OBJECT_UPDATED:pgd_cccccccccccccccccccccccc:usr_dddddddddddddddddddddddd:obj_42');
  });

  it('returns no coalescing key for non-collapsible events', () => {
    const event = buildActivityEvent({ ...base, type: 'PLAYGROUND_CREATED' });
    expect(coalesceKey(event)).toBeNull();
  });
});
