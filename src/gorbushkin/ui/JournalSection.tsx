import { memo, useEffect, useState } from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import { selectUser } from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { addJournalListener, type GbJournalEntry, getJournalEntries } from '../journal';
import {
  formatDateTime, getIsJournalFailure, getJournalEventLabel, getJournalOutcomeLabel, getPeerName,
} from './labels';

import useLastCallback from '../../hooks/useLastCallback';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  currentUserId?: string;
};

type JournalRow = {
  key: string;
  entry: GbJournalEntry;
  peerName: string;
};

const ENTRY_LIMIT = 50;

const JournalSection = ({ currentUserId }: OwnProps) => {
  const [rows, setRows] = useState<JournalRow[]>([]);

  const load = useLastCallback(async () => {
    const entries = currentUserId ? await getJournalEntries(currentUserId, ENTRY_LIMIT) : [];
    // The names are read once per load: the journal is a record, and a renamed buyer is not worth following
    const global = getGlobal();

    setRows(entries.map((entry) => ({
      key: `${entry.date}:${entry.type}:${entry.notificationId ?? ''}`,
      entry,
      peerName: entry.peerId ? getPeerName(selectUser(global, entry.peerId), entry.peerId) : '',
    })));
  });

  useEffect(() => {
    void load();

    return addJournalListener(load);
  }, [currentUserId]);

  return (
    <div className={styles.section}>
      <h4 className={styles.title}>Журнал</h4>
      {rows.length ? (
        <div className={styles.journal}>
          {rows.map(({ key, entry, peerName }) => (
            <div key={key} className={styles.journalRow}>
              <span className={styles.journalTime}>{formatDateTime(entry.date, undefined, true)}</span>
              <span className={styles.journalText}>
                {getJournalEventLabel(entry)}
                {Boolean(peerName) && ` → ${peerName}`}
                {': '}
                <span className={buildClassName(getIsJournalFailure(entry) ? styles.failure : styles.success)}>
                  {getJournalOutcomeLabel(entry)}
                </span>
                {Boolean(entry.detail) && <span className={styles.journalDetail}>{entry.detail}</span>}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className={styles.hint}>Пока пусто.</p>
      )}
    </div>
  );
};

export default memo(JournalSection);
