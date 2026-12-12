import { createContext } from 'react';

import type { BackupFiles } from '@/data/contracts/backupFiles';

/**
 * Narrow context for the one stable backup file adapter, built at the
 * composition root like `GuideMetadataContext`, so the backup screen stays
 * decoupled from `src/platform` (issue #123).
 */
export const BackupFilesContext = createContext<BackupFiles | undefined>(
  undefined,
);
