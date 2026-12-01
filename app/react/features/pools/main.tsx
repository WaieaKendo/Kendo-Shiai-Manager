// The Pools view (Registration -> Pools): one React island in the legacy page (index.html, loaded
// with the other screens by app/react/main.tsx; the build lists its files in the service worker's
// APP_SHELL, so an offline device has them): the contents of #poolOutput. The island reads the pools from the store
// (useStoreSelector) and builds what is shown; renderPools() and toggleEditPools() only record the
// request (division, view or editor) and signal it (app/modules/react-bridges/pools.js) and never
// write these elements (M.13). The division select, Regenerate and #poolOutput's class stay
// legacy. If this module does not load, the legacy code shows a "Pools could not load" notice
// instead (41-react-pools.js, on DOMContentLoaded).
import { mountIsland } from '../../shared/lib/island.tsx';
import { PoolOutput } from './Pools.tsx';

interface LegacyWindow {
  /** Set here once the island is mounted; the legacy fallback notice checks it. */
  ksmPoolsMounted?: boolean;
}

const output = document.querySelector('#poolsReg #poolOutput');
if (!output) throw new Error('KSM Pools: #poolsReg #poolOutput is missing');

mountIsland(output, <PoolOutput />);
(window as unknown as LegacyWindow).ksmPoolsMounted = true;
