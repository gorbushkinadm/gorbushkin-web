import { memo, useEffect, useState } from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import { selectUser } from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { getDeviceClockLead } from '../clock';
import {
  addJournalListener, type GbJournalEntry, getJournalEntries, getJournalMoment,
} from '../journal';
import {
  formatJournalTime,
  getIsJournalFailure,
  getIsJournalSkip,
  getJournalDetail,
  getJournalEventLabel,
  getJournalOutcomeLabel,
  getPeerName,
  JOURNAL_EVENT_TITLE,
  JOURNAL_TIME_TITLE,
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
  // By the clock of Moscow, the one the hours of the answers are read by
  time: string;
  // What the code says of the entry, when the outcome has not said it in the seller's words
  detail?: string;
};

const ENTRY_LIMIT = 50;

const JournalSection = ({ currentUserId }: OwnProps) => {
  const [rows, setRows] = useState<JournalRow[]>([]);

  const load = useLastCallback(async () => {
    const entries = currentUserId ? await getJournalEntries(currentUserId, ENTRY_LIMIT) : [];
    // The names are read once per load: the journal is a record, and a renamed buyer is not worth following
    const global = getGlobal();
    const lead = getDeviceClockLead();

    setRows(entries.map((entry) => ({
      key: `${entry.date}:${entry.type}:${entry.status ?? ''}:${entry.notificationId ?? ''}`,
      entry,
      peerName: entry.peerId ? getPeerName(selectUser(global, entry.peerId), entry.peerId) : '',
      time: formatJournalTime(getJournalMoment(entry, lead)),
      detail: getJournalDetail(entry),
    })));
  });

  useEffect(() => {
    void load();

    return addJournalListener(load);
  }, [currentUserId]);

  return (
    <div className={styles.section}>
      {rows.length ? (
        <div className={styles.journal}>
          <div className={buildClassName(styles.journalRow, styles.journalHead)}>
            <span className={styles.journalTime}>{JOURNAL_TIME_TITLE}</span>
            <span className={styles.journalText}>{JOURNAL_EVENT_TITLE}</span>
          </div>
          {rows.map(({
            key, entry, peerName, time, detail,
          }) => (
            <div key={key} className={styles.journalRow}>
              <span className={styles.journalTime}>{time}</span>
              <span className={styles.journalText}>
                {getJournalEventLabel(entry)}
                {Boolean(peerName) && ` → ${peerName}`}
                {': '}
                <span className={getOutcomeClassName(entry)}>
                  {getJournalOutcomeLabel(entry)}
                </span>
                {Boolean(detail) && <span className={styles.journalDetail}>{detail}</span>}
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

// Green for what was done, red for what failed, and the colour of a note for what the seller's own
// settings left undone
function getOutcomeClassName(entry: GbJournalEntry) {
  if (getIsJournalSkip(entry)) return styles.journalSkip;

  return getIsJournalFailure(entry) ? styles.failure : styles.success;
}

export default memo(JournalSection);
