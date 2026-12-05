/**
 * The real headless Chromium for the UI-FIX-D layout rows: dsh-connector-test-helpers' launcher
 * (page/chrome) with this suite's binary variable (FBTEST_CHROME) and profile prefix.
 */
import { launch as launchWith } from 'dsh-connector-test-helpers/page/chrome'
import { CHROME } from './constants.mjs'

export const launch = () => launchWith({ env: CHROME.env, tempPrefix: CHROME.tempPrefix })
