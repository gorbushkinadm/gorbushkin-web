import {
  memo, useEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';
import { getActions } from '../../global';

import type { GbClientUser, GbClientUsers } from '../types';

import buildClassName from '../../util/buildClassName';
import { fetchClientUsers, GbApiError } from '../backend';
import { getServerNow } from '../clock';
import { getErrorText } from '../errors';
import { logGb } from '../log';
import { findNamedUser } from '../resolve';
import {
  getClientUsersErrorLabel,
  getClientUsersHint,
  getClientUsersSummary,
  getUserNotFoundLabel,
  getUserSearchErrorLabel,
  MODULE_VIEW_TITLES,
  USERS_ANSWERS_TITLE,
  USERS_EMPTY_LABEL,
  USERS_LAST_ANSWER_TITLE,
  USERS_LOADING_LABEL,
  USERS_NAME_TITLE,
  USERS_SEEN_TITLE,
  USERS_SINCE_TITLE,
  USERS_STATUS_TITLE,
} from './labels';
import { sortClientUsers } from './usersList';

import useInterval from '../../hooks/schedulers/useInterval';
import useLastCallback from '../../hooks/useLastCallback';

import UserRow from './UserRow';

import modalStyles from './GorbushkinModal.module.scss';
import styles from './UsersPanel.module.scss';

type OwnProps = {
  onClose: NoneToVoidFunction;
};

// Who is here changes while the list is looked at
const REFRESH_INTERVAL_MS = 30000;
// The server gives the list no more: the sign-in is over, or the account is not an admin's
const REFUSAL_STATUSES = new Set<number | undefined>([401, 403]);
const TITLES = [
  USERS_NAME_TITLE, USERS_STATUS_TITLE, USERS_SEEN_TITLE, USERS_ANSWERS_TITLE, USERS_LAST_ANSWER_TITLE,
  USERS_SINCE_TITLE,
];

// The users of the client, for an admin. Read from the server when the window opens and for as long as it is
// open, and kept nowhere: these are names of people, and the browser may not be the admin's alone.
const UsersPanel = ({ onClose }: OwnProps) => {
  const [list, setList] = useState<GbClientUsers | undefined>();
  const [error, setError] = useState<string | undefined>();
  // The readings by their numbers: the last one that was begun, and the last one that is shown
  const begunRef = useRef(0);
  const shownRef = useRef(0);
  // Whose username was pressed last
  const pressedIdRef = useRef<number | undefined>();
  const now = getServerNow();

  const load = useLastCallback(async () => {
    // Nobody looks at a tab that is not on the screen; the first reading is made all the same
    if (document.hidden && shownRef.current) return;

    begunRef.current += 1;
    const reading = begunRef.current;
    let newList: GbClientUsers | undefined;
    let newError: string | undefined;
    let isRefused = false;
    try {
      newList = await fetchClientUsers();
    } catch (err) {
      logGb('Users read failed', err);
      const status = err instanceof GbApiError ? err.status : undefined;
      isRefused = REFUSAL_STATUSES.has(status);
      newError = getClientUsersErrorLabel(status, err instanceof Error ? err.message : String(err));
    }

    // An answer that comes after the answer to a later reading is older than what is shown
    if (reading < shownRef.current) return;
    shownRef.current = reading;

    // What was read before stays under the error, unless it is not for this account to see any more
    if (newList || isRefused) setList(newList);
    setError(newError);
  });

  useInterval(load, REFRESH_INTERVAL_MS);

  // What was read before the tab went out of sight is as old as that
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!document.hidden) void load();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [load]);

  const users = useMemo(() => list && sortClientUsers(list.users), [list]);

  // The username in the list may be somebody else's by now, and an admin would write to that somebody. So the
  // chat is opened by the id, once Telegram has said that the username leads there.
  const handleUsernameClick = useLastCallback(async ({ telegram_user_id: id, username }: GbClientUser) => {
    pressedIdRef.current = id;

    let user;
    let message = getUserNotFoundLabel(username);
    try {
      user = (await findNamedUser(String(id), username))?.user;
    } catch (err) {
      logGb('Username not resolved', err);
      message = getUserSearchErrorLabel(username, getErrorText(err));
    }

    // Another user was pressed meanwhile, or the window was closed: Teact empties the refs of what it unmounts
    if (pressedIdRef.current !== id) return;

    if (user) {
      onClose();
      getActions().openChat({ id: user.id });
    } else {
      getActions().showNotification({ message });
    }
  });

  return (
    <div className={modalStyles.section}>
      {list && (
        <>
          <p className={modalStyles.stats}>{getClientUsersSummary(list.users, now)}</p>
          <p className={buildClassName(modalStyles.hint, styles.hint)}>{getClientUsersHint(list.online_seconds)}</p>
        </>
      )}
      {Boolean(error) && <p className={modalStyles.error}>{error}</p>}
      {!list && !error && <p className={modalStyles.hint}>{USERS_LOADING_LABEL}</p>}
      {users && (users.length ? (
        <div className={styles.users} role="table" aria-label={MODULE_VIEW_TITLES.users}>
          <div className={buildClassName(styles.row, styles.head)} role="row">
            {TITLES.map((title) => (
              <div key={title} className={styles.cell} role="columnheader">{title}</div>
            ))}
          </div>
          {users.map((user) => (
            <UserRow
              key={user.telegram_user_id}
              user={user}
              now={now}
              onUsernameClick={handleUsernameClick}
            />
          ))}
        </div>
      ) : (
        <p className={modalStyles.hint}>{USERS_EMPTY_LABEL}</p>
      ))}
    </div>
  );
};

export default memo(UsersPanel);
