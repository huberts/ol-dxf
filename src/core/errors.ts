import { translate } from './i18n/index.js';
import type { MessageKey, MessageParams } from './i18n/index.js';

/**
 * Error reported to the user. `message` is already translated; `key` and `params` allow an application
 * to translate it again (`translate(error.key, error.params, 'en')`) or to react to a specific problem.
 */
export class DxfError extends Error {
  readonly key: MessageKey;
  readonly params: MessageParams;

  constructor(key: MessageKey, params: MessageParams = {}, locale?: string) {
    super(translate(key, params, locale));
    this.name = 'DxfError';
    this.key = key;
    this.params = params;
  }
}
