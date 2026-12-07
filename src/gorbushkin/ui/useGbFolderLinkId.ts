import type { GlobalState } from '../../global/types';

import { addGbFolderViewListener, getGbFolderLinkId } from '../folderView';
import useModuleValue from './useModuleValue';

import useSelector from '../../hooks/data/useSelector';

function selectChatFoldersById(global: GlobalState) {
  return global.chatFolders.byId;
}

// The folder the way into the window of the module stands under: the folder of the answers, while the
// seller has it switched on and Telegram has it. Without such a folder the link stays under the tabs of
// the two sites, where it stood before there were folders: there is no other way into the window.
export default function useGbFolderLinkId() {
  const [folderId] = useModuleValue(addGbFolderViewListener, getGbFolderLinkId);
  const foldersById = useSelector(selectChatFoldersById);

  return folderId !== undefined && foldersById[folderId] ? folderId : undefined;
}
