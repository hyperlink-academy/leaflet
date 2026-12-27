import {
  type InterfaceState,
  useIdentityData,
} from "components/IdentityProvider";
import { updateIdentityInterfaceState } from "actions/updateIdentityInterfaceState";

export function useReaderFollowsPostTheme() {
  let { identity, mutate } = useIdentityData();
  let state = identity?.interface_state as InterfaceState | null | undefined;

  return {
    followsPostTheme: state?.readerFollowsPostTheme !== false,
    setFollowsPostTheme: async (readerFollowsPostTheme: boolean) => {
      if (!identity) return;
      let interface_state: InterfaceState = {
        dashboards: {},
        ...state,
        readerFollowsPostTheme,
      };
      mutate({ ...identity, interface_state }, { revalidate: false });
      await updateIdentityInterfaceState(interface_state);
    },
  };
}
