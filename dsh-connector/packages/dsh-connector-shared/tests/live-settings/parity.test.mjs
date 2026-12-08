// dsh-connector-shared's live-settings must behave as the heartbeat's sanctioned copy: both run the one contract in dsh-test-support.
import * as implementation from 'dsh-connector-shared/live-settings'
import { registerLiveSettingsContract } from 'dsh-test-support/live-settings-contract'

registerLiveSettingsContract(implementation, 'dsh-connector-shared live-settings')
