// Types for update-steps.mjs, so its test is type-checked.
/** The steps an update needs, given the repository paths it changed. */
export function updateSteps(changedFiles: readonly string[]): { install: boolean; build: boolean };
