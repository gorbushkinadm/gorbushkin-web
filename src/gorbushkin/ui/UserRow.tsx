import { memo } from '../../lib/teact/teact';

import type { GbClientUser } from '../types';

import buildClassName from '../../util/buildClassName';
import {
  formatUserDay,
  formatUserMoment,
  getClientUserAnswers,
  getClientUserName,
  getClientUserTodayLabel,
  USERS_ANSWERS_TITLE,
  USERS_LAST_ANSWER_TITLE,
  USERS_NO_ANSWERS_LABEL,
  USERS_OFFLINE_LABEL,
  USERS_ONLINE_LABEL,
  USERS_PAID_LABEL,
  USERS_PAID_TITLE,
  USERS_SEEN_LABEL,
  USERS_SINCE_TITLE,
} from './labels';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import styles from './UsersPanel.module.scss';

type OwnProps = {
  user: GbClientUser;
  // The moment the list is drawn at, by the clock of the server and in milliseconds
  now: number;
  onUsernameClick: (user: GbClientUser) => Promise<void>;
};

const SECOND_MS = 1000;

// One user of the client: a row of the table, and on a narrow screen a card
const UserRow = ({ user, now, onUsernameClick }: OwnProps) => {
  const {
    telegram_user_id: id, first_name: firstName, last_name: lastName, username, online: isOnline, paid: isPaid,
    seen_at: seenAt, first_seen_at: firstSeenAt, last_sent_at: lastSentAt,
  } = user;
  // The window waits for the word of Telegram on the username, and the press must not look lost meanwhile
  const [isAsking, markAsking, unmarkAsking] = useFlag();
  const { tone, text: answers, note: answersNote } = getClientUserAnswers(user, now);
  const today = getClientUserTodayLabel(user);
  // What the first line says already is not said twice
  const hasName = Boolean(firstName || lastName);

  const handleUsernameClick = useLastCallback(async () => {
    if (isAsking) return;

    markAsking();
    await onUsernameClick(user);
    unmarkAsking();
  });

  const usernameLink = Boolean(username) && (
    <button
      type="button"
      className={buildClassName(styles.username, isAsking && styles.asking)}
      onClick={handleUsernameClick}
    >
      {`@${username}`}
    </button>
  );

  return (
    <div className={styles.row} role="row">
      <div className={buildClassName(styles.cell, styles.who)} role="cell">
        <span className={styles.name} dir="auto">{hasName || !username ? getClientUserName(user) : usernameLink}</span>
        {isPaid && <span className={styles.paid} title={USERS_PAID_TITLE}>{USERS_PAID_LABEL}</span>}
        {(hasName || Boolean(username)) && (
          <span className={styles.note}>
            {hasName && usernameLink}
            {hasName && Boolean(username) && ' · '}
            <span className={styles.id}>{`id ${id}`}</span>
          </span>
        )}
      </div>
      <div className={styles.cell} role="cell">
        <span className={buildClassName(styles.dot, isOnline && styles.online)} aria-hidden />
        {isOnline ? USERS_ONLINE_LABEL : USERS_OFFLINE_LABEL}
      </div>
      <div className={styles.cell} role="cell">
        <span className={styles.label}>{`${USERS_SEEN_LABEL}: `}</span>
        {formatUserMoment(seenAt * SECOND_MS, now)}
      </div>
      <div className={buildClassName(styles.cell, styles.wholeLine)} role="cell">
        <span className={styles.label}>{`${USERS_ANSWERS_TITLE}: `}</span>
        <span className={styles[tone]}>{answers}</span>
        {Boolean(answersNote) && <span className={styles.note}>{answersNote}</span>}
      </div>
      <div className={buildClassName(styles.cell, styles.wholeLine)} role="cell">
        <span className={styles.label}>{`${USERS_LAST_ANSWER_TITLE}: `}</span>
        {lastSentAt ? formatUserMoment(lastSentAt * SECOND_MS, now) : (
          <span className={styles.off}>{USERS_NO_ANSWERS_LABEL}</span>
        )}
        {Boolean(today) && <span className={styles.note}>{today}</span>}
      </div>
      <div className={buildClassName(styles.cell, styles.wholeLine)} role="cell">
        <span className={styles.label}>{`${USERS_SINCE_TITLE} `}</span>
        {formatUserDay(firstSeenAt * SECOND_MS)}
      </div>
    </div>
  );
};

export default memo(UserRow);
