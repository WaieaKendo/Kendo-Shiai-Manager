// The React bridges (step 3d of #136): the classic code that signals the React islands (app/react) and keeps the
// state they read. Each file runs its load-time side effects (the "module could not load" notices, the listeners) from an
// init…() function; initReactBridges() runs them in the order the files used to load, from app/main.js, right after
// initBootstrap() (app/modules/boot.js).
import {initCourtBridge} from './court.js';
import {initLibraryBridge} from './library.js';
import {initLiveScoresBridge} from './live-scores.ts';
import {initOverviewBridge} from './overview.ts';
import {initPoolsBridge} from './pools.ts';
import {initRegistrationBridge} from './registration.js';
import {initResultsBridge} from './results.ts';
import {initSetupBridge} from './setup.js';
import {initShellBridge} from './shell.js';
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
