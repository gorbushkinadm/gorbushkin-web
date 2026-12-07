import { memo } from '../../lib/teact/teact';

import { GB_SITE_URL } from '../config';
import buildClassName from '../../util/buildClassName';
import useGbFolderLinkId from './useGbFolderLinkId';

import GorbushkinSettingsLink from './GorbushkinSettingsLink';
import ManualReplyLink from './ManualReplyLink';

import styles from './GorbushkinTabs.module.scss';

const AUTO_REPLY_LABEL = 'Автоответчик';
const TABS_LABEL = 'Способ ответа';

// Two sites, one pair of tabs. On the main site the seller answers by hand, and this client answers by
// itself. The client is a site of its own: the Telegram session lives in the browser storage of its origin,
// out of reach of the code of the main site. So the tabs are links between the two, in the same order
// on both, and here "Автоответчик" is the current one.
// A build that names no main site shows no tabs. The way into the window of the module stands under them
// in any build, until the seller has the folder of the answers: then it stands under the name of that
// folder, and only there (`GorbushkinFolderLink`).
const GorbushkinTabs = () => {
  const hasFolderLink = useGbFolderLinkId() !== undefined;

  return (
    <div className={styles.root}>
      {Boolean(GB_SITE_URL) && (
        <nav className={styles.tabs} aria-label={TABS_LABEL}>
          <span className={buildClassName(styles.tab, styles.current)} aria-current="page">
            {AUTO_REPLY_LABEL}
          </span>
          <ManualReplyLink className={styles.tab} />
        </nav>
      )}
      {!hasFolderLink && <GorbushkinSettingsLink className={styles.settings} />}
    </div>
  );
};

export default memo(GorbushkinTabs);
