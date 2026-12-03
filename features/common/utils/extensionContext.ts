/**
 * @file Extension Context Validity Helper
 * @module features/common/utils/extensionContext
 * @description Centralizes checks for whether the MV3 extension runtime context is still active
 * (i.e., not invalidated after an extension update, reload, or disable).
 */

/**
 * Checks whether the current extension runtime context is valid.
 * Returns `false` in stale content scripts after an extension update/reload
 * or when running outside an extension environment.
 *
 * @returns {boolean} True if `chrome.runtime.id` is defined and truthy.
 */
export function isExtensionContextValid(): boolean {
    try {
        return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
    } catch {
        return false;
    }
}
