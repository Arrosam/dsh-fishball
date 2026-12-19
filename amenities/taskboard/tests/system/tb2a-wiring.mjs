/**
 * Historical test-only seam (fishball-taskboard system worlds). It used to wrap the scheduler factory to
 * supply the fake core's enqueueForProject / withdrawProjectTask callbacks when index.js did not pass
 * them into createScheduler. index.js now passes both callbacks, so no seam is needed and this module
 * deliberately installs no module hooks or wrappers.
 */
export {}
