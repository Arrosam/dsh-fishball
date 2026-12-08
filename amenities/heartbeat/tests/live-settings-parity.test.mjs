// The heartbeat's copy of live-settings must behave as dsh-connector-shared's: both run the one contract in dsh-test-support.
import * as implementation from '../src/live-settings.js'
import { registerLiveSettingsContract } from 'dsh-test-support/live-settings-contract'

registerLiveSettingsContract(implementation, 'fishball-heartbeat live-settings')
