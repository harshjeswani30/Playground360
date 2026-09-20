import { describe, expect, it } from 'vitest';
import { buildActivityEvent, type ActivityEvent } from '@playground/shared';
import { HeuristicProvider } from '../src/heuristic.js';
import type { ActivityWindow, SupervisionRule } from '../src/provider.js';

const provider = new HeuristicProvider();

const BASE = {
  source: 'web' as const,
  organizationId: 'org_aaaaaaaaaaaaaaaaaaaaaaaa',
  workspaceId: 'wsp_bbbbbbbbbbbbbbbbbbbbbbbb',
  playgroundId: 'pgd_cccccccccccccccccccccccc',
};

const STUDENT_A = 'usr_studenta000000000000000';
const STUDENT_B = 'usr_studentb000000000000000';

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

const RULE_INSTRUCTION =
  'Students must build the projectile model themselves. ' +
  'They should not import an existing completed file or paste a finished implementation. ' +
  'Alert me if activity strongly suggests the instructions were not followed.';

async function rule(instruction: string = RULE_INSTRUCTION): Promise<SupervisionRule> {
  const criteria = await provider.interpretRule(instruction);
  if (!criteria) throw new Error('rule interpretation failed');
  return { id: 'air_test', instruction, criteria, interpretedBy: 'heuristic' };
}

function window(subjectId: string, subjectName: string, events: ActivityEvent[]): ActivityWindow {
  return {
    subjectId,
    subjectName,
    playgroundId: BASE.playgroundId,
    assignmentId: 'asg_test',
    fromAt: new Date(Date.now() - 2 * 60 * 60_000),
    toAt: new Date(),
    events,
    totalEvents: events.length,
  };
}

describe('rule interpretation', () => {
  it('derives import, paste, construction and timing signals from the instruction', async () => {
    const criteria = await provider.interpretRule(RULE_INSTRUCTION);
    expect(criteria).not.toBeNull();

    const kinds = criteria!.signals.map((signal) => signal.kind);
    expect(kinds).toContain('bulk_import');
    expect(kinds).toContain('bulk_insert');
    expect(kinds).toContain('low_construction');
  });

  it('picks up restricted file extensions mentioned in the instruction', async () => {
    const criteria = await provider.interpretRule('Do not import a completed .dwg or .step file.');
    const keyword = criteria?.signals.find((signal) => signal.kind === 'restricted_keyword');
    expect(keyword).toBeDefined();
    expect(keyword!.params.terms).toEqual(['.dwg', '.step']);
  });

  it('returns null for an instruction it cannot map to any signal', async () => {
    const criteria = await provider.interpretRule('The weather is nice today.');
    expect(criteria).toBeNull();
  });
});

describe('analysis — the §78 scenarios', () => {
  it('flags the bulk-import pattern (Student B)', async () => {
    const testRule = await rule();

    const events: ActivityEvent[] = [
      buildActivityEvent({ ...BASE, type: 'ASSIGNMENT_STARTED', actor: { id: STUDENT_B, name: 'Student B' }, occurredAt: minutesAgo(12) }),
      buildActivityEvent({
        ...BASE,
        type: 'FILE_IMPORTED',
        actor: { id: STUDENT_B, name: 'Student B' },
        target: { type: 'file', id: 'fil_1', label: 'projectile_complete.py' },
        metadata: { objectsAdded: 148, charactersInserted: 4640, importedFrom: 'upload' },
        occurredAt: minutesAgo(12),
      }),
      buildActivityEvent({
        ...BASE,
        type: 'CODE_FILE_CREATED',
        actor: { id: STUDENT_B, name: 'Student B' },
        target: { type: 'code_file', id: 'cfl_1', label: 'projectile.py' },
        metadata: { charactersInserted: 4640, singleInsert: true },
        occurredAt: minutesAgo(11),
      }),
      buildActivityEvent({
        ...BASE,
        type: 'CODE_FILE_UPDATED',
        actor: { id: STUDENT_B, name: 'Student B' },
        target: { type: 'code_file', id: 'cfl_1', label: 'projectile.py' },
        metadata: { charactersInserted: 18 },
        occurredAt: minutesAgo(9),
      }),
      buildActivityEvent({ ...BASE, type: 'CODE_EXECUTED', actor: { id: STUDENT_B, name: 'Student B' }, occurredAt: minutesAgo(7) }),
      buildActivityEvent({ ...BASE, type: 'ASSIGNMENT_SUBMITTED', actor: { id: STUDENT_B, name: 'Student B' }, occurredAt: minutesAgo(5) }),
    ];

    const finding = await provider.analyze(window(STUDENT_B, 'Student B', events), testRule);

    expect(finding).not.toBeNull();
    expect(finding!.confidence).toBe('HIGH');
    expect(finding!.score).toBeGreaterThanOrEqual(0.7);

    const signalIds = finding!.evidence.map((item) => item.signalId);
    expect(signalIds).toContain('bulk-import');
    expect(signalIds).toContain('bulk-insert');
    expect(signalIds).toContain('fast-submit');

    // The reason never accuses (§34).
    expect(finding!.reason.toLowerCase()).not.toContain('cheat');
    expect(finding!.reason).toContain('observation for review');
  });

  it('does not flag incremental construction (Student A)', async () => {
    const testRule = await rule();

    const events: ActivityEvent[] = [
      buildActivityEvent({ ...BASE, type: 'ASSIGNMENT_STARTED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(52) }),
    ];

    // Nine incremental edits, ~90 characters each — a normal build-up.
    for (let i = 0; i < 9; i += 1) {
      events.push(
        buildActivityEvent({
          ...BASE,
          type: 'CODE_FILE_UPDATED',
          actor: { id: STUDENT_A, name: 'Student A' },
          target: { type: 'code_file', id: 'cfl_a', label: 'projectile.py' },
          metadata: { charactersInserted: 90 + i * 20, charactersDeleted: 8 },
          occurredAt: minutesAgo(48 - i * 4),
        }),
      );
    }

    events.push(buildActivityEvent({ ...BASE, type: 'CODE_EXECUTED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(9) }));
    events.push(buildActivityEvent({ ...BASE, type: 'ASSIGNMENT_SUBMITTED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(6) }));

    const finding = await provider.analyze(window(STUDENT_A, 'Student A', events), testRule);

    // Either no finding at all, or a low-confidence one that does not accuse.
    if (finding) {
      expect(finding.confidence).toBe('LOW');
      expect(finding.score).toBeLessThan(testRule.criteria.thresholds.MEDIUM);
    } else {
      expect(finding).toBeNull();
    }
  });

  it('ignores a small import that does not meet the bulk threshold', async () => {
    const testRule = await rule();

    const events: ActivityEvent[] = [
      buildActivityEvent({ ...BASE, type: 'ASSIGNMENT_STARTED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(30) }),
      buildActivityEvent({
        ...BASE,
        type: 'FILE_IMPORTED',
        actor: { id: STUDENT_A, name: 'Student A' },
        target: { type: 'file', id: 'fil_2', label: 'reference.csv' },
        metadata: { objectsAdded: 5 },
        occurredAt: minutesAgo(28),
      }),
      ...Array.from({ length: 12 }, (_, i) =>
        buildActivityEvent({
          ...BASE,
          type: 'CODE_FILE_UPDATED',
          actor: { id: STUDENT_A, name: 'Student A' },
          metadata: { charactersInserted: 150 },
          occurredAt: minutesAgo(26 - i * 2),
        }),
      ),
      buildActivityEvent({ ...BASE, type: 'ASSIGNMENT_SUBMITTED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(2) }),
    ];

    const finding = await provider.analyze(window(STUDENT_A, 'Student A', events), testRule);
    expect(finding).toBeNull();
  });
});

describe('summaries', () => {
  it('summarises a normal working session with concrete figures', async () => {
    const events: ActivityEvent[] = [
      buildActivityEvent({ ...BASE, type: 'USER_JOINED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(60) }),
      ...Array.from({ length: 10 }, (_, i) =>
        buildActivityEvent({
          ...BASE,
          type: 'OBJECT_CREATED',
          actor: { id: STUDENT_A, name: 'Student A' },
          occurredAt: minutesAgo(55 - i * 4),
        }),
      ),
      buildActivityEvent({ ...BASE, type: 'QUESTION_CREATED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(20) }),
      buildActivityEvent({ ...BASE, type: 'ASSIGNMENT_SUBMITTED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(5) }),
    ];

    const summary = await provider.summarize(window(STUDENT_A, 'Student A', events));

    expect(summary.sufficientEvidence).toBe(true);
    expect(summary.body).toContain('Student A');
    expect(summary.body).toContain('10 canvas objects');
    expect(summary.stats.objectCreations).toBe(10);
    expect(summary.stats.questionsAsked).toBe(1);
    expect(summary.stats.submissions).toBe(1);
  });

  it('refuses to summarise thin evidence instead of inventing detail', async () => {
    const events = [
      buildActivityEvent({ ...BASE, type: 'USER_JOINED', actor: { id: STUDENT_A, name: 'Student A' }, occurredAt: minutesAgo(10) }),
    ];

    const summary = await provider.summarize(window(STUDENT_A, 'Student A', events));

    expect(summary.sufficientEvidence).toBe(false);
    expect(summary.body).toContain('not enough recorded activity');
    expect(summary.body).toContain('not evidence of anything');
  });
});
