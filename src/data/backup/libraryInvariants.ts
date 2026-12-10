import { canonicalWatchUrl } from '@/domain/guides/youtubeUrl';

import type { BackupData, BackupRow } from './backupFormat';

/**
 * Library invariants a restore checks on the latest-shape rows (issue #123,
 * plan §3.4 stage 6). Each is something SQLite itself **accepts**, so the
 * scratch database's constraints cannot catch it, and each would leave the
 * library in a state no screen can produce.
 *
 * Pure functions over rows: they never see SQL or the file text.
 */

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * The only guide picture addresses a restore keeps. Anything else would make
 * the Guides list load an image from a host the file chose (normalisation n2).
 */
const THUMBNAIL_PREFIX = 'https://i.ytimg.com/';

function rows(data: BackupData, table: keyof BackupData): BackupRow[] {
  return data[table] ?? [];
}

/** Positions per parent are exactly 0..n-1. */
function contiguous(
  list: BackupRow[],
  parentKey: (row: BackupRow) => BackupValueKey,
): boolean {
  const byParent = new Map<BackupValueKey, number[]>();
  for (const row of list) {
    const parent = parentKey(row);
    const positions = byParent.get(parent) ?? [];
    positions.push(row.position as number);
    byParent.set(parent, positions);
  }
  for (const positions of byParent.values()) {
    const sorted = [...positions].sort((left, right) => left - right);
    if (sorted.some((position, index) => position !== index)) {
      return false;
    }
  }
  return true;
}

type BackupValueKey = string | number | null | undefined;

export type InvariantFailure =
  | 'step-progress-pattern'
  | 'active-step-pattern'
  | 'positions'
  | 'pattern-without-section'
  | 'counters-per-owner'
  | 'guide-video'
  | 'negative-instant';

/**
 * The first invariant the rows break, or `undefined`. Expects rows already
 * loaded into a database at the latest schema, so every reference resolves.
 */
export function firstInvariantFailure(
  data: BackupData,
): InvariantFailure | undefined {
  const stepPattern = new Map<string, string>();
  for (const step of rows(data, 'pattern_step')) {
    stepPattern.set(step.id as string, step.pattern_id as string);
  }

  // (a) a completion belongs to its own step's pattern.
  for (const progress of rows(data, 'pattern_step_progress')) {
    if (stepPattern.get(progress.step_id as string) !== progress.pattern_id) {
      return 'step-progress-pattern';
    }
  }

  // (b) the active step is a step of the same pattern.
  for (const progress of rows(data, 'pattern_progress')) {
    const active = progress.active_step_id;
    if (active !== null && stepPattern.get(active as string) !== progress.pattern_id) {
      return 'active-step-pattern';
    }
  }

  // (c) positions are contiguous from 0 per parent.
  const counters = rows(data, 'counter');
  if (
    !contiguous(rows(data, 'pattern_section'), (row) => row.pattern_id) ||
    !contiguous(rows(data, 'pattern_step'), (row) => row.section_id) ||
    !contiguous(rows(data, 'guide_step'), (row) => row.guide_id) ||
    !contiguous(
      counters.filter((row) => row.owner_kind === 'pattern'),
      (row) => row.pattern_id,
    ) ||
    !contiguous(
      counters.filter((row) => row.owner_kind === 'guide'),
      (row) => row.guide_id,
    )
  ) {
    return 'positions';
  }

  // (d) every pattern has at least one section.
  const withSection = new Set(
    rows(data, 'pattern_section').map((row) => row.pattern_id),
  );
  if (rows(data, 'pattern').some((row) => !withSection.has(row.id))) {
    return 'pattern-without-section';
  }

  // (e) at most one counter per owner (architecture §6, enforced by the
  // counter repository, not by the schema).
  const owners = new Set<string>();
  for (const counter of counters) {
    const owner = `${String(counter.owner_kind)}:${String(counter.pattern_id ?? counter.guide_id)}`;
    if (owners.has(owner)) {
      return 'counters-per-owner';
    }
    owners.add(owner);
  }

  // (f) a guide's video id and the address "Open in YouTube" opens.
  for (const guide of rows(data, 'imported_guide')) {
    const videoId = guide.video_id as string;
    if (!VIDEO_ID.test(videoId) || guide.source_url !== canonicalWatchUrl(videoId)) {
      return 'guide-video';
    }
  }

  // (g) instants are not negative.
  for (const table of Object.keys(data) as (keyof BackupData)[]) {
    for (const row of rows(data, table)) {
      for (const [column, value] of Object.entries(row)) {
        if (column.endsWith('_at') && typeof value === 'number' && value < 0) {
          return 'negative-instant';
        }
      }
    }
  }

  return undefined;
}

/**
 * Normalisation n2: a guide picture address that is not a YouTube picture
 * address becomes `NULL`. Returns how many were cleared. Mutates the rows it
 * is given, which are the restore's own staged copies.
 */
export function clearForeignThumbnails(data: BackupData): number {
  let cleared = 0;
  for (const guide of rows(data, 'imported_guide')) {
    const url = guide.thumbnail_url;
    if (typeof url === 'string' && !url.startsWith(THUMBNAIL_PREFIX)) {
      guide.thumbnail_url = null;
      cleared += 1;
    }
  }
  return cleared;
}
