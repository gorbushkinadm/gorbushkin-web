import { memo } from '../../lib/teact/teact';

import useGbFolderLinkId from './useGbFolderLinkId';

import GorbushkinSettingsLink from './GorbushkinSettingsLink';

import styles from './GorbushkinFolderLink.module.scss';
import tabsStyles from './GorbushkinTabs.module.scss';

type OwnProps = {
  // The folder whose chats the left column shows now, if it is a folder
  folderId?: number;
};

// The way into the window of the module, under the name of the folder of the answers and nowhere else
// while there is such a folder. Mounted by the list of the folders, right above the chats.
const GorbushkinFolderLink = ({ folderId }: OwnProps) => {
  const linkFolderId = useGbFolderLinkId();
  if (folderId === undefined || folderId !== linkFolderId) return undefined;

  return (
    <div className={styles.root}>
      <GorbushkinSettingsLink className={tabsStyles.settings} />
    </div>
  );
};

export default memo(GorbushkinFolderLink);
