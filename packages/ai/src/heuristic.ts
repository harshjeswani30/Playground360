import type {
  ActivityWindow,
  AIProvider,
  AnalysisEvidenceItem,
  AnalysisFinding,
  RuleCriteria,
  RuleSignal,
  SupervisionRule,
  WorkSummary,
} from './provider.js';

/**
 * The heuristic provider.
 *
 * A deterministic rule engine — no model, no API key, no network. It exists for
 * two reasons:
 *
 *   1. The product's AI supervision must work (and be testable) without any
 *      external dependency; "AI off" cannot mean "supervision silently broken".
 *   2. Every LLM provider's output should be reducible to the same signal
 *      structure, so the analyzer below is the shared evaluation core and an
 *      LLM only improves *interpretation* (instruction → criteria), not the
 *      verdict logic.
 *
 * Language rule (§34): findings describe observed *patterns*, never intent.
 * "An existing file with many objects was imported" — not "the student cheated".
 */

const DEFAULT_THRESHOLDS = { LOW: 0.3, MEDIUM: 0.5, HIGH: 0.7 };

export class HeuristicProvider implements AIProvider {
  readonly name = 'heuristic';

  // -------------------------------------------------------------------------
  // Interpretation (§32)
  // -------------------------------------------------------------------------

  /**
   * Derives criteria from the instruction by keyword matching.
   *
   * Deliberately conservative: an instruction it cannot map to at least one
   * signal returns null so the rule stays disabled rather than matching
   * nothing while appearing active.
   */
  async interpretRule(instruction: string): Promise<RuleCriteria | null> {
    const text = instruction.toLowerCase();

    const signals: RuleSignal[] = [];

    const mentionsImport =
      /\b(import|uploaded file|existing (file|model|solution)|ready-made|pre-made|download(ed)? (file|model))\b/.test(
        text,
      );
    if (mentionsImport) {
      signals.push({
        id: 'bulk-import',
        kind: 'bulk_import',
        params: { minObjectsAdded: 40 },
        weight: 0.45,
      });
      signals.push({ id: 'file-import', kind: 'file_import', params: {}, weight: 0.2 });
    }

    const mentionsPaste =
      /\b(paste|copied|bulk|large (insert|insertion)|in one (go|step)|whole (file|code|solution))\b/.test(text);
    if (mentionsPaste) {
      signals.push({
        id: 'bulk-insert',
        kind: 'bulk_insert',
        params: { minCharacters: 1200 },
        weight: 0.4,
      });
    }

    const mentionsScratch =
      /\b(scratch|step.by.step|incremental|themselves|yourself|derivation|gradually)\b/.test(text);
    if (mentionsScratch) {
      signals.push({
        id: 'low-construction',
        kind: 'low_construction',
        params: { maxEditsBeforeSubmit: 10 },
        weight: 0.3,
      });
    }

    const mentionsQuick = /\b(within|under|quick(ly)?|short(ly)?|minutes)\b/.test(text);
    if (mentionsQuick || mentionsPaste) {
      signals.push({
        id: 'fast-submit',
        kind: 'fast_submit',
        params: { maxMinutes: 8 },
        weight: 0.25,
      });
    }

    // Restricted terms quoted in the instruction, e.g. "do not import a .dwg".
    const extensions = [...instruction.matchAll(/\.[a-z0-9]{2,5}\b/gi)].map((match) =>
      match[0]!.toLowerCase(),
    );
    if (extensions.length > 0) {
      signals.push({
        id: 'restricted-keyword',
        kind: 'restricted_keyword',
        params: { terms: extensions },
        weight: 0.2,
      });
    }

    if (signals.length === 0) return null;

    return { signals, thresholds: DEFAULT_THRESHOLDS };
  }

  // -------------------------------------------------------------------------
  // Analysis (§33)
  // -------------------------------------------------------------------------

  async analyze(window: ActivityWindow, rule: SupervisionRule): Promise<AnalysisFinding | null> {
    const evidence: AnalysisEvidenceItem[] = [];
    let score = 0;

    const startedAt = firstTimestampOf(window, 'ASSIGNMENT_STARTED');
    const submittedAt = lastTimestampOf(window, 'ASSIGNMENT_SUBMITTED');

    for (const signal of rule.criteria.signals) {
      const result = evaluateSignal(signal, window, { startedAt, submittedAt });
      if (result) {
        score += signal.weight;
        evidence.push(...result);
      }
    }

    score = Math.min(1, score);
    if (score < rule.criteria.thresholds.LOW) return null;

    const confidence = confidenceFor(score, rule.criteria.thresholds);

    return {
      ruleId: rule.id,
      subjectId: window.subjectId,
      title: 'Activity is inconsistent with the assignment instructions',
      reason: buildReason(rule, evidence),
      score,
      confidence,
      evidence,
      provider: this.name,
    };
  }

  // -------------------------------------------------------------------------
  // Summaries (§37)
  // -------------------------------------------------------------------------

  async summarize(window: ActivityWindow): Promise<WorkSummary> {
    const stats = computeStats(window);

    // Rough active time: span between first and last event, capped sensibly.
    const activeMinutes =
      window.events.length > 1
        ? Math.min(
            24 * 60,
            Math.round(
              (new Date(window.events[window.events.length - 1]!.occurredAt).getTime() -
                new Date(window.events[0]!.occurredAt).getTime()) /
                60_000,
            ),
          )
        : 0;

    const sufficientEvidence = window.events.length >= 5;

    if (!sufficientEvidence) {
      return {
        subjectId: window.subjectId,
        body: `There is not enough recorded activity for ${window.subjectName} in this window to say anything reliable — only ${window.events.length} event${window.events.length === 1 ? '' : 's'} were found. This is not evidence of anything.`,
        stats: { ...stats, activeMinutes },
        sufficientEvidence: false,
        provider: this.name,
      };
    }

    const parts: string[] = [];

    parts.push(
      `${window.subjectName} was active for approximately ${activeMinutes} minute${activeMinutes === 1 ? '' : 's'} across ${window.events.length} recorded action${window.events.length === 1 ? '' : 's'}.`,
    );

    if (stats.filesImported > 0) {
      parts.push(
        `${stats.filesImported} file${stats.filesImported === 1 ? ' was' : 's were'} imported, which is worth reviewing if the assignment expected original work.`,
      );
    }

    if (stats.objectCreations > 0) {
      parts.push(
        `${stats.objectCreations} canvas object${stats.objectCreations === 1 ? '' : 's'} were created${stats.codeEdits > 0 ? `, plus ${stats.codeEdits} code edit${stats.codeEdits === 1 ? '' : 's'}` : ''}.`,
      );
    } else if (stats.codeEdits > 0) {
      parts.push(`${stats.codeEdits} code edit${stats.codeEdits === 1 ? ' was' : 's were'} recorded.`);
    }

    if (stats.documentsEdited > 0) {
      parts.push(`${stats.documentsEdited} document edit${stats.documentsEdited === 1 ? '' : 's'} were made.`);
    }

    if (stats.runsExecuted > 0) {
      parts.push(`Code was run ${stats.runsExecuted} time${stats.runsExecuted === 1 ? '' : 's'}.`);
    }

    if (stats.questionsAsked > 0) {
      parts.push(`${stats.questionsAsked} question${stats.questionsAsked === 1 ? ' was' : 's were'} asked.`);
    }
    if (stats.commentsPosted > 0) {
      parts.push(`${stats.commentsPosted} comment${stats.commentsPosted === 1 ? ' was' : 's were'} posted.`);
    }

    if (stats.submissions > 0) {
      parts.push(`The assignment was submitted ${stats.submissions === 1 ? 'once' : `${stats.submissions} times`}.`);
    }

    return {
      subjectId: window.subjectId,
      body: parts.join(' '),
      stats: { ...stats, activeMinutes },
      sufficientEvidence: true,
      provider: this.name,
    };
  }
}

// ---------------------------------------------------------------------------
// Signal evaluation
// ---------------------------------------------------------------------------

interface WindowAnchors {
  startedAt: string | null;
  submittedAt: string | null;
}

function evaluateSignal(
  signal: RuleSignal,
  window: ActivityWindow,
  anchors: WindowAnchors,
): AnalysisEvidenceItem[] | null {
  const evidence: AnalysisEvidenceItem[] = [];

  switch (signal.kind) {
    case 'file_import': {
      for (const event of window.events) {
        if (event.type === 'FILE_IMPORTED') {
          evidence.push({
            eventId: event.id,
            at: event.occurredAt,
            note: `${event.target?.label ?? 'A file'} was imported`,
            signalId: signal.id,
          });
        }
      }
      return evidence.length > 0 ? evidence : null;
    }

    case 'bulk_import': {
      const minimum = Number(signal.params.minObjectsAdded ?? 40);
      for (const event of window.events) {
        const objectsAdded = Number(event.metadata.objectsAdded ?? 0);
        if ((event.type === 'FILE_IMPORTED' || event.type === 'FILE_UPLOADED') && objectsAdded >= minimum) {
          evidence.push({
            eventId: event.id,
            at: event.occurredAt,
            note: `${event.target?.label ?? 'A file'} produced ${objectsAdded} objects at once`,
            signalId: signal.id,
          });
        }
      }
      return evidence.length > 0 ? evidence : null;
    }

    case 'bulk_insert': {
      const minimum = Number(signal.params.minCharacters ?? 1200);
      for (const event of window.events) {
        const inserted = Number(event.metadata.charactersInserted ?? 0);
        const singleInsert = event.metadata.singleInsert === true;
        if ((event.type === 'CODE_FILE_CREATED' || event.type === 'DOCUMENT_UPDATED') && inserted >= minimum) {
          evidence.push({
            eventId: event.id,
            at: event.occurredAt,
            note: `${event.target?.label ?? 'A file'} appeared with roughly ${inserted} characters${singleInsert ? ' in a single insert' : ''}`,
            signalId: signal.id,
          });
        }
      }
      return evidence.length > 0 ? evidence : null;
    }

    case 'low_construction': {
      const maximum = Number(signal.params.maxEditsBeforeSubmit ?? 10);
      if (!anchors.submittedAt) return null;

      const edits = window.events.filter(
        (event) => event.type === 'CODE_FILE_UPDATED' || event.type === 'OBJECT_UPDATED',
      ).length;

      if (edits <= maximum) {
        const sample = edits > 0
          ? window.events.find((event) => event.type === 'CODE_FILE_UPDATED' || event.type === 'OBJECT_UPDATED')
          : window.events.find((event) => event.type === 'ASSIGNMENT_SUBMITTED');

        if (sample) {
          evidence.push({
            eventId: sample.id,
            at: sample.occurredAt,
            note: `Only ${edits} incremental edit${edits === 1 ? '' : 's'} before submitting`,
            signalId: signal.id,
          });
        }
      }
      return evidence.length > 0 ? evidence : null;
    }

    case 'fast_submit': {
      const maximum = Number(signal.params.maxMinutes ?? 8);
      if (!anchors.startedAt || !anchors.submittedAt) return null;

      const minutes =
        (new Date(anchors.submittedAt).getTime() - new Date(anchors.startedAt).getTime()) / 60_000;
      if (minutes >= 0 && minutes <= maximum) {
        const submitEvent = window.events.find((event) => event.type === 'ASSIGNMENT_SUBMITTED');
        if (submitEvent) {
          evidence.push({
            eventId: submitEvent.id,
            at: submitEvent.occurredAt,
            note: `Submitted about ${Math.round(minutes)} minute${Math.round(minutes) === 1 ? '' : 's'} after starting`,
            signalId: signal.id,
          });
        }
      }
      return evidence.length > 0 ? evidence : null;
    }

    case 'restricted_keyword': {
      const terms = (signal.params.terms as string[]) ?? [];
      if (terms.length === 0) return null;

      for (const event of window.events) {
        const label = (event.target?.label ?? '').toLowerCase();
        const matched = terms.find((term) => label.endsWith(term));
        if (matched && (event.type === 'FILE_IMPORTED' || event.type === 'FILE_UPLOADED' || event.type === 'CODE_FILE_CREATED')) {
          evidence.push({
            eventId: event.id,
            at: event.occurredAt,
            note: `${event.target?.label ?? 'A file'} matches the restricted pattern “${matched}”`,
            signalId: signal.id,
          });
        }
      }
      return evidence.length > 0 ? evidence : null;
    }

    case 'offhours_activity':
      // Reserved for future use; requires the assignment's scheduled window.
      return null;

    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function firstTimestampOf(window: ActivityWindow, type: string): string | null {
  const event = window.events.find((candidate) => candidate.type === type);
  return event?.occurredAt ?? null;
}

function lastTimestampOf(window: ActivityWindow, type: string): string | null {
  for (let i = window.events.length - 1; i >= 0; i -= 1) {
    if (window.events[i]!.type === type) return window.events[i]!.occurredAt;
  }
  return null;
}

function confidenceFor(score: number, thresholds: RuleCriteria['thresholds']): 'LOW' | 'MEDIUM' | 'HIGH' {
  if (score >= thresholds.HIGH) return 'HIGH';
  if (score >= thresholds.MEDIUM) return 'MEDIUM';
  return 'LOW';
}

function buildReason(rule: SupervisionRule, evidence: AnalysisEvidenceItem[]): string {
  const signalNotes = evidence.slice(0, 4).map((item) => item.note).join('; ');
  return (
    `The recorded activity shows a pattern the rule was asked to watch for — ${signalNotes}. ` +
    `This is an observation for review, not a conclusion; the teacher decides what it means. ` +
    `(Rule: “${rule.instruction.slice(0, 160)}”)`
  );
}

function computeStats(window: ActivityWindow): WorkSummary['stats'] {
  let objectCreations = 0;
  let codeEdits = 0;
  let documentsEdited = 0;
  let filesImported = 0;
  let commentsPosted = 0;
  let questionsAsked = 0;
  let runsExecuted = 0;
  let submissions = 0;

  for (const event of window.events) {
    switch (event.type) {
      case 'OBJECT_CREATED': objectCreations += 1; break;
      case 'CODE_FILE_UPDATED': codeEdits += 1; break;
      case 'DOCUMENT_UPDATED': documentsEdited += 1; break;
      case 'FILE_IMPORTED': filesImported += 1; break;
      case 'COMMENT_CREATED': commentsPosted += 1; break;
      case 'QUESTION_CREATED': questionsAsked += 1; break;
      case 'CODE_EXECUTED': runsExecuted += 1; break;
      case 'ASSIGNMENT_SUBMITTED': submissions += 1; break;
      default: break;
    }
  }

  return {
    activeMinutes: 0,
    eventsAnalysed: window.events.length,
    objectCreations,
    codeEdits,
    documentsEdited,
    filesImported,
    commentsPosted,
    questionsAsked,
    runsExecuted,
    submissions,
  };
}
