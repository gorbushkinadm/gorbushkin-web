import { useEffect, useState } from '../../lib/teact/teact';

import useLastCallback from '../../hooks/useLastCallback';

type Subscribe = (listener: NoneToVoidFunction) => NoneToVoidFunction;

// Keeps a value of the module on the screen: it is read again whenever the module tells its listeners,
// so nothing has to be asked on a timer. `subscribe` and `getValue` are functions that never change.
export default function useModuleValue<T>(subscribe: Subscribe, getValue: () => T) {
  const [value, setValue] = useState<T>(getValue);

  const refresh = useLastCallback(() => {
    setValue(getValue());
  });

  useEffect(() => {
    // The value may have changed between the first render and the subscription
    refresh();

    return subscribe(refresh);
  }, [subscribe]);

  return [value, refresh] as const;
}
