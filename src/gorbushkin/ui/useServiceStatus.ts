import {
  addOnlineListener, addServiceListener, getIsOnline, getIsServiceActive,
} from '../lifecycle';
import { getServiceStatus } from './labels';
import { selectIsMasterTab } from './moduleState';
import useModuleValue from './useModuleValue';

import useSelector from '../../hooks/data/useSelector';

// Where the service is, as seen from this tab, kept fresh while a window shows what depends on it
export default function useServiceStatus() {
  const isMasterTab = useSelector(selectIsMasterTab);
  const [isActive] = useModuleValue(addServiceListener, getIsServiceActive);
  const [isOnline] = useModuleValue(addOnlineListener, getIsOnline);

  return getServiceStatus({ isActive, isOnline, isMasterTab });
}
