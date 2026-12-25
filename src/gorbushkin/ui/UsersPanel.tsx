import { memo, useMemo, useState } from '../../lib/teact/teact';
import { getActions } from '../../global';

import type { GbClientUsers } from '../types';

import buildClassName from '../../util/buildClassName';
import { fetchClientUsers, GbApiError } from '../backend';
import { getServerNow } from '../clock';
import { logGb } from '../log';
import {
  getClientUsersErrorLabel,
  getClientUsersHint,
  getClientUsersSummary,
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
const TITLES = [
  USERS_NAME_TITLE, USERS_STATUS_TITLE, USERS_SEEN_TITLE, USERS_ANSWERS_TITLE, USERS_LAST_ANSWER_TITLE,
  USERS_SINCE_TITLE,
];

// The users of the client, for an admin. Read from the server when the window opens and for as long as it is
// open, and kept nowhere: these are names of people, and the browser may not be the admin's alone.
const UsersPanel = ({ onClose }: OwnProps) => {
  const [list, setList] = useState<GbClientUsers | undefined>();
  const [error, setError] = useState<string | undefined>();
  const now = getServerNow();

  const load = useLastCallback(async () => {
    // Nobody looks at a tab that is not on the screen; the first reading is made all the same
    if (document.hidden && list) return;

    try {
      setList(await fetchClientUsers());
      setError(undefined);
    } catch (err) {
      logGb('Users read failed', err);
      // What was read before stays under the error
      setError(getClientUsersErrorLabel(
        err instanceof GbApiError ? err.status : undefined,
        err instanceof Error ? err.message : String(err),
      ));
    }
  });

  useInterval(load, REFRESH_INTERVAL_MS);

  const users = useMemo(() => list && sortClientUsers(list.users), [list]);

  const handleUsernameClick = useLastCallback((username: string) => {
    onClose();
    getActions().openChatByUsername({ username });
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
