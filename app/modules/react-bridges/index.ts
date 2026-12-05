// The React bridges (step 3d of #136): the classic code that signals the React islands (app/react) and keeps the
// state they read. Each file runs its load-time side effects (the "module could not load" notices, the listeners) from an
// init…() function; initReactBridges() runs them in the order the files used to load, from app/main.ts, right after
// initBootstrap() (app/modules/boot.js).
import {initCourtBridge} from './court.ts';
import {initLibraryBridge} from './library.ts';
import {initLiveScoresBridge} from './live-scores.ts';
import {initOverviewBridge} from './overview.ts';
import {initPoolsBridge} from './pools.ts';
import {initRegistrationBridge} from './registration.ts';
import {initResultsBridge} from './results.ts';
import {initSetupBridge} from './setup.ts';
import {initShellBridge} from './shell.ts';
import {initTvBridge} from './tv.ts';

export function initReactBridges(){
  initCourtBridge();
  initLiveScoresBridge();
  initTvBridge();
  initResultsBridge();
  initOverviewBridge();
  initLibraryBridge();
  initPoolsBridge();
  initSetupBridge();
  initRegistrationBridge();
  initShellBridge();
}
