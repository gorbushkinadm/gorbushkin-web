import { memo } from '../../lib/teact/teact';

import { GB_SITE_URL } from '../config';
import buildClassName from '../../util/buildClassName';

import ManualReplyLink from './ManualReplyLink';

import styles from './GorbushkinTabs.module.scss';

const AUTO_REPLY_LABEL = 'Отвечать автоматически';
const TABS_LABEL = 'Способ ответа';

// Two sites, one pair of tabs. On the main site the seller answers by hand, and this client answers by
// itself. The client is a site of its own: the Telegram session lives in the browser storage of its origin,
// out of reach of the code of the main site. So the tabs are links between the two, in the same order
// on both, and here "Отвечать автоматически" is the current one.
// A build that names no main site shows no tabs.
const GorbushkinTabs = () => {
  if (!GB_SITE_URL) return undefined;

  return (
    <nav className={styles.root} aria-label={TABS_LABEL}>
      <ManualReplyLink className={styles.tab} />
      <span className={buildClassName(styles.tab, styles.current)} aria-current="page">
        {AUTO_REPLY_LABEL}
      </span>
    </nav>
  );
};

export default memo(GorbushkinTabs);
